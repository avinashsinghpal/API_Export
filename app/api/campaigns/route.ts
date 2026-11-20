import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { CreateCampaignSchema } from "@/lib/validations";
import { leadsStore } from "@/lib/leads-store";
import { buildRfc2822Message, sendGmailMessage } from "@/lib/gmail";
import { resolveAttachment } from "@/lib/attachments";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { getSmtpStatus, EmailNotConfiguredError } from "@/lib/smtp";

async function getSentTodayCount(workspaceId: string): Promise<number> {
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  if (process.env.DATABASE_URL) {
    try {
      const count = await prisma.lead.count({
        where: {
          emailStatus: "sent",
          updatedAt: { gte: startOfDay },
        },
      });
      return count;
    } catch { }
  }

  // Fallback to leadsStore
  const { leads } = leadsStore.listLeads(workspaceId, { limit: 1000 });
  const sentToday = leads.filter(
    (l) => l.emailStatus === "sent" && l.updatedAt && new Date(l.updatedAt) >= startOfDay
  ).length;
  return sentToday;
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    const campaigns = leadsStore.listCampaigns(auth.workspaceId);
    const settings = leadsStore.getSettings();
    const sentToday = await getSentTodayCount(auth.workspaceId);

    return NextResponse.json({
      campaigns,
      sentToday,
      dailyCap: settings.dailyCap || 40,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 401 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    const body = await req.json();
    const input = CreateCampaignSchema.parse(body);

    const smtpStatus = getSmtpStatus();
    if (!smtpStatus.configured && !smtpStatus.dryRun) {
      return NextResponse.json(
        {
          error:
            "Email is not configured. Add SMTP_USER and SMTP_PASS (Gmail app password) to .env.local.",
        },
        { status: 400 }
      );
    }

    const settings = leadsStore.getSettings();
    const dailyCap = input.sendConfig.dailyCap || settings.dailyCap || 40;
    const sentToday = await getSentTodayCount(auth.workspaceId);
    const remainingToday = Math.max(0, dailyCap - sentToday);

    if (remainingToday <= 0) {
      return NextResponse.json(
        {
          error: `Daily outreach sending limit reached (${sentToday}/${dailyCap} emails sent today). Limit resets at midnight UTC.`,
        },
        { status: 429 }
      );
    }

    const { leads } = leadsStore.listLeads(auth.workspaceId, { limit: 500 });

    // Filter recipients: valid email + B2B + uncontacted + not suppressed
    const eligibleLeads = leads.filter((l) => {
      if (input.leadIds && input.leadIds.length > 0) {
        return input.leadIds.includes(l.id);
      }
      if (l.emailValid !== true) return false;
      if (l.aiClass !== "b2b") return false;
      if (input.sendConfig.skipAlreadyContacted && l.emailStatus !== "not_sent") return false;
      if (leadsStore.isSuppressed(auth.workspaceId, l.email)) return false;
      return true;
    });

    const targetList = eligibleLeads.slice(0, Math.min(eligibleLeads.length, remainingToday));

    let attachment = input.attachmentId ? resolveAttachment(input.attachmentId) : null;

    let sentCount = 0;
    let bounceCount = 0;
    let campaignStatus: "active" | "completed" | "paused" = "active";
    const sendResults: Array<{
      leadId: string;
      email: string;
      company: string;
      status: "sent" | "failed";
      error?: string;
    }> = [];

    for (let i = 0; i < targetList.length; i++) {
      const lead = targetList[i];

      // Delay between emails to mimic human sending and preserve domain reputation
      if (i > 0 && process.env.NODE_ENV !== "test") {
        const sendCfg = input.sendConfig as any;
        const minD = sendCfg.delayMin || sendCfg.delayMinSeconds || 60;
        const maxD = Math.max(minD, sendCfg.delayMax || sendCfg.delayMaxSeconds || 120);
        const delaySec = Math.floor(Math.random() * (maxD - minD + 1)) + minD;
        await new Promise((r) => setTimeout(r, delaySec * 1000));
      }

      try {
        const rawMime = await buildRfc2822Message({
          toEmail: lead.email,
          toName: lead.contactName,
          companyName: lead.company,
          product: input.product,
          country: lead.country,
          state: lead.state,
          subjectTemplate: input.subject,
          bodyTemplate: input.bodyTemplate,
          attachmentPath: attachment?.filePath,
          attachmentFilename: attachment?.filename,
          workspaceId: auth.workspaceId,
          senderName: settings.senderName,
          senderEmail: settings.senderEmail,
          senderAddress: settings.senderAddress,
        });

        const dispatchResult = await sendGmailMessage(rawMime);

        if (!dispatchResult.simulated) {
          leadsStore.updateLead(lead.id, auth.workspaceId, {
            emailStatus: "sent",
          });
        }

        sentCount++;
        sendResults.push({
          leadId: lead.id,
          email: lead.email,
          company: lead.company,
          status: "sent",
        });
      } catch (sendErr: any) {
        logger.error({ leadId: lead.id, error: sendErr.message }, "Failed to send email to lead");
        sendResults.push({
          leadId: lead.id,
          email: lead.email,
          company: lead.company,
          status: "failed",
          error: sendErr.message,
        });

        // Detect potential bounces / invalid mailbox
        if (/bounce|invalid recipient|does not exist|mailbox unavailable/i.test(sendErr.message)) {
          bounceCount++;
        }

        // Auto-stop if bounce rate > 5% after at least 3 attempts
        if (input.sendConfig.autoStopBounce && i + 1 >= 3) {
          const bounceRatePct = (bounceCount / (i + 1)) * 100;
          if (bounceRatePct > 5.0) {
            logger.warn(
              { bounceCount, attempts: i + 1, bounceRatePct },
              "Pausing campaign due to bounce threshold exceeded (>5%)"
            );
            campaignStatus = "paused";
            break;
          }
        }
      }
    }

    if (campaignStatus !== "paused" && sentCount === targetList.length && targetList.length > 0) {
      campaignStatus = "completed";
    }

    let dbCampaign: any = null;
    if (process.env.DATABASE_URL) {
      try {
        dbCampaign = await prisma.campaign.create({
          data: {
            workspaceId: auth.workspaceId,
            name: input.name,
            product: input.product,
            country: input.country,
            subject: input.subject,
            bodyTemplate: input.bodyTemplate,
            attachmentId: input.attachmentId,
            sentToday: sentCount,
            totalSent: sentCount,
            bounceCount,
            status: campaignStatus,
          },
        });
      } catch { }
    }

    const campaign = leadsStore.createCampaign(auth.workspaceId, {
      name: input.name,
      product: input.product,
      country: input.country,
      subject: input.subject,
      bodyTemplate: input.bodyTemplate,
      attachmentId: input.attachmentId,
      sent: sentCount,
      delivered: 0,
      bounced: bounceCount,
      status: campaignStatus,
    });

    const successMessage = smtpStatus.dryRun
      ? `SIMULATED - ${sentCount} emails simulated (EMAIL_DRY_RUN=true, no emails sent).`
      : campaignStatus === "paused"
      ? `Campaign paused: High bounce rate detected (>5%). Dispatched ${sentCount} emails.`
      : `Campaign started! Dispatched ${sentCount} emails.`;

    return NextResponse.json({
      success: true,
      simulated: smtpStatus.dryRun,
      campaign: {
        ...campaign,
        id: dbCampaign?.id || campaign.id,
      },
      sentCount,
      bounceCount,
      status: campaignStatus,
      results: sendResults,
      message: successMessage,
    });
  } catch (err: any) {
    if (err instanceof EmailNotConfiguredError || err.name === "EmailNotConfiguredError") {
      return NextResponse.json(
        {
          error:
            "Email is not configured. Add SMTP_USER and SMTP_PASS (Gmail app password) to .env.local.",
        },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: err.message || "Failed to start campaign" }, { status: 400 });
  }
}
