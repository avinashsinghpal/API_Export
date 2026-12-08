import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { CreateCampaignSchema } from "@/lib/validations";
import { leadsStore } from "@/lib/leads-store";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { getSmtpStatus, EmailNotConfiguredError } from "@/lib/smtp";
import { getDailySendBudget } from "@/lib/smtp-budget";
import { campaignRunner } from "@/lib/campaign-runner";
import { validateSenderIdentity } from "@/lib/sender-guard";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    await leadsStore.ensureReady();
    const campaigns = leadsStore.listCampaigns(auth.workspaceId);
    const budget = await getDailySendBudget(auth.workspaceId);

    return NextResponse.json({
      campaigns,
      sentToday: budget.sentToday,
      dailyCap: budget.allowedToday,
      remainingToday: budget.remainingToday,
      warmupDay: budget.warmupDay,
      isWarmup: budget.isWarmup,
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

    if (!smtpStatus.dryRun) {
      const settings = leadsStore.getSettings();
      const compliance = validateSenderIdentity(settings);
      if (!compliance.valid) {
        return NextResponse.json(
          {
            error: `Sender Compliance Guard: ${compliance.errors.join(" ")}`,
            complianceErrors: compliance.errors,
          },
          { status: 400 }
        );
      }
    }

    const budget = await getDailySendBudget(auth.workspaceId);
    if (budget.remainingToday <= 0) {
      return NextResponse.json(
        {
          error: `Daily outreach sending limit reached (${budget.sentToday}/${budget.allowedToday} emails sent today). Limit resets at midnight UTC.`,
        },
        { status: 429 }
      );
    }

    await leadsStore.ensureReady();
    const { leads } = leadsStore.listLeads(auth.workspaceId, { limit: 10000 });

    // Strict eligibility checking
    let eligibleLeads = leads;

    if (input.leadIds && input.leadIds.length > 0) {
      const selectedLeads = leads.filter((l) => input.leadIds!.includes(l.id));

      // Check for non-B2B leads
      const nonB2B = selectedLeads.filter((l) => l.aiClass !== "b2b");
      const hasOverride = Boolean(input.override || input.overrideNonB2B);

      if (nonB2B.length > 0 && !hasOverride) {
        return NextResponse.json(
          {
            error: `Selected leads include ${nonB2B.length} lead(s) not classified as B2B. Please confirm override to proceed.`,
            requiresOverride: true,
            nonB2BCount: nonB2B.length,
          },
          { status: 400 }
        );
      }

      eligibleLeads = selectedLeads.filter((l) => {
        if (!l.email || !l.email.trim()) return false;
        if (l.emailValid !== true) return false;
        if (leadsStore.isSuppressed(auth.workspaceId, l.email)) return false;
        if (input.sendConfig.skipAlreadyContacted && l.emailStatus === "sent") return false;
        return true;
      });
    } else {
      eligibleLeads = leads.filter((l) => {
        if (!l.email || !l.email.trim()) return false;
        if (l.emailValid !== true) return false;
        if (l.aiClass !== "b2b") return false;
        if (leadsStore.isSuppressed(auth.workspaceId, l.email)) return false;
        if (input.sendConfig.skipAlreadyContacted && l.emailStatus !== "not_sent") return false;
        return true;
      });
    }

    const targetList = eligibleLeads.slice(0, Math.min(eligibleLeads.length, budget.remainingToday));

    if (targetList.length === 0) {
      const pool = input.leadIds?.length
        ? leads.filter((l) => input.leadIds!.includes(l.id))
        : leads;
      const withEmail = pool.filter((l) => Boolean(l.email && l.email.trim())).length;
      const validEmail = pool.filter((l) => Boolean(l.email && l.email.trim()) && l.emailValid === true).length;
      const validB2B = pool.filter(
        (l) => Boolean(l.email && l.email.trim()) && l.emailValid === true && l.aiClass === "b2b"
      ).length;
      const notSent = pool.filter(
        (l) =>
          Boolean(l.email && l.email.trim()) &&
          l.emailValid === true &&
          l.aiClass === "b2b" &&
          (!input.sendConfig.skipAlreadyContacted || l.emailStatus === "not_sent")
      ).length;

      return NextResponse.json(
        {
          error: `No eligible leads available for outreach matching the safety criteria (checked ${pool.length} leads: ${withEmail} with email, ${validEmail} valid email, ${validB2B} B2B classified, ${notSent} uncontacted, ${budget.remainingToday} daily budget left).`,
        },
        { status: 400 }
      );
    }

    // Create Campaign record in DB & memory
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
            sentToday: 0,
            totalSent: 0,
            bounceCount: 0,
            status: "queued",
          },
        });
      } catch (err: any) {
        logger.warn({ error: err.message }, "Prisma campaign creation failed");
      }
    }

    const campaign = leadsStore.createCampaign(auth.workspaceId, {
      name: input.name,
      product: input.product,
      country: input.country,
      subject: input.subject,
      bodyTemplate: input.bodyTemplate,
      attachmentId: input.attachmentId,
      sent: 0,
      delivered: 0,
      bounced: 0,
      status: "queued" as any,
    });

    const campaignId = dbCampaign?.id || campaign.id;

    // Enqueue into asynchronous background runner
    await campaignRunner.enqueue(campaignId, {
      workspaceId: auth.workspaceId,
      name: input.name,
      product: input.product,
      country: input.country,
      subject: input.subject,
      bodyTemplate: input.bodyTemplate,
      attachmentId: input.attachmentId,
      leadIds: targetList.map((l) => l.id),
      sendConfig: input.sendConfig,
    });

    // If sync requested (e.g. testing)
    if ((body as any)?.sync === true) {
      await campaignRunner.waitForCompletion(campaignId, 3000);
    }

    const message = smtpStatus.dryRun
      ? `SIMULATED - Outreach queued in simulation mode for ${targetList.length} lead(s) (EMAIL_DRY_RUN=true, no real emails).`
      : `Outreach campaign queued! Processing ${targetList.length} recipient(s) in background.`;

    return NextResponse.json({
      success: true,
      simulated: smtpStatus.dryRun,
      campaignId,
      campaign: {
        ...campaign,
        id: campaignId,
        status: "queued",
      },
      plannedCount: targetList.length,
      effectiveDailyLimit: budget.allowedToday,
      remainingToday: budget.remainingToday,
      status: "queued",
      message,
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
