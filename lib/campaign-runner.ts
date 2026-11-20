import { leadsStore, StoredLead } from "./leads-store";
import { prisma } from "./db";
import { logger } from "./logger";
import * as gmail from "./gmail";
import { resolveAttachment } from "./attachments";
import { classifySmtpError } from "./smtp";
import { getDailySendBudget, recordSendLog } from "./smtp-budget";

export interface CampaignProgressLog {
  timestamp: string;
  level: "info" | "warn" | "error";
  message: string;
}

export interface CampaignProgress {
  campaignId: string;
  workspaceId: string;
  status: "queued" | "running" | "paused" | "cancelled" | "completed" | "failed";
  totalPlanned: number;
  sentCount: number;
  failedCount: number;
  bouncedCount: number;
  simulatedCount: number;
  currentLeadIndex: number;
  currentLeadEmail?: string;
  currentLeadCompany?: string;
  lastError?: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  logs: CampaignProgressLog[];
}

export interface CampaignRunOptions {
  workspaceId: string;
  name: string;
  product: string;
  country: string;
  subject: string;
  bodyTemplate: string;
  attachmentId?: string;
  leadIds: string[];
  sendConfig: {
    dailyCap?: number;
    delayMinSeconds?: number;
    delayMaxSeconds?: number;
    delayMin?: number;
    delayMax?: number;
    warmUpMode?: boolean;
    skipAlreadyContacted?: boolean;
    autoStopBounce?: boolean;
    respectBusinessHours?: boolean;
  };
}

class CampaignRunner {
  private activeJobs: Map<string, CampaignProgress> = new Map();
  private abortControllers: Map<string, AbortController> = new Map();
  private jobOptions: Map<string, CampaignRunOptions> = new Map();

  /**
   * Enqueues a new campaign for asynchronous dispatch.
   */
  public async enqueue(
    campaignId: string,
    options: CampaignRunOptions
  ): Promise<{ plannedCount: number }> {
    const plannedCount = options.leadIds.length;

    const progress: CampaignProgress = {
      campaignId,
      workspaceId: options.workspaceId,
      status: "queued",
      totalPlanned: plannedCount,
      sentCount: 0,
      failedCount: 0,
      bouncedCount: 0,
      simulatedCount: 0,
      currentLeadIndex: 0,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      logs: [
        {
          timestamp: new Date().toISOString(),
          level: "info",
          message: `Campaign "${options.name}" queued with ${plannedCount} target recipients.`,
        },
      ],
    };

    this.activeJobs.set(campaignId, progress);
    this.jobOptions.set(campaignId, options);

    // Kick off runner asynchronously without blocking the caller
    setTimeout(() => {
      this.runCampaign(campaignId).catch((err) => {
        logger.error({ campaignId, error: err.message }, "Unexpected error in campaign execution loop");
      });
    }, 0);

    return { plannedCount };
  }

  /**
   * Pauses an active or running campaign.
   */
  public async pause(campaignId: string): Promise<boolean> {
    const job = this.activeJobs.get(campaignId);
    if (!job) return false;

    job.status = "paused";
    job.updatedAt = new Date().toISOString();
    this.addLog(campaignId, "info", "Campaign paused by user or policy.");

    // Trigger abort for sleep delays
    const controller = this.abortControllers.get(campaignId);
    if (controller) {
      controller.abort();
    }

    await this.syncCampaignState(job);
    return true;
  }

  /**
   * Resumes a paused campaign.
   */
  public async resume(campaignId: string): Promise<boolean> {
    const job = this.activeJobs.get(campaignId);
    if (!job || job.status !== "paused") return false;

    job.status = "running";
    job.updatedAt = new Date().toISOString();
    this.addLog(campaignId, "info", "Campaign resumed.");

    await this.syncCampaignState(job);

    setTimeout(() => {
      this.runCampaign(campaignId).catch((err) => {
        logger.error({ campaignId, error: err.message }, "Error in resumed campaign execution");
      });
    }, 0);

    return true;
  }

  /**
   * Cancels a campaign.
   */
  public async cancel(campaignId: string): Promise<boolean> {
    const job = this.activeJobs.get(campaignId);
    if (!job) return false;

    job.status = "cancelled";
    job.finishedAt = new Date().toISOString();
    job.updatedAt = new Date().toISOString();
    this.addLog(campaignId, "info", "Campaign cancelled.");

    const controller = this.abortControllers.get(campaignId);
    if (controller) {
      controller.abort();
    }

    await this.syncCampaignState(job);
    return true;
  }

  /**
   * Returns live progress of a campaign.
   */
  public getProgress(campaignId: string): CampaignProgress | null {
    const job = this.activeJobs.get(campaignId);
    if (job) return { ...job };

    // Fallback lookup from leadsStore or DB
    const memCamp = leadsStore.listCampaigns("default-workspace").find((c) => c.id === campaignId);
    if (memCamp) {
      return {
        campaignId,
        workspaceId: memCamp.workspaceId,
        status: (memCamp.status as any) || "completed",
        totalPlanned: memCamp.sent + memCamp.bounced,
        sentCount: memCamp.sent,
        failedCount: 0,
        bouncedCount: memCamp.bounced,
        simulatedCount: 0,
        currentLeadIndex: memCamp.sent,
        startedAt: memCamp.date,
        updatedAt: memCamp.date,
        logs: [],
      };
    }

    return null;
  }

  /**
   * Waits for a campaign to complete, pause, fail, or cancel (primarily used in tests).
   */
  public async waitForCompletion(campaignId: string, timeoutMs: number = 5000): Promise<CampaignProgress> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const job = this.activeJobs.get(campaignId);
      if (!job) break;
      if (job.status === "completed" || job.status === "paused" || job.status === "cancelled" || job.status === "failed") {
        return job;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    const job = this.activeJobs.get(campaignId);
    if (!job) throw new Error(`Campaign ${campaignId} not found in runner`);
    return job;
  }

  private addLog(campaignId: string, level: "info" | "warn" | "error", message: string) {
    const job = this.activeJobs.get(campaignId);
    if (!job) return;
    job.logs.push({
      timestamp: new Date().toISOString(),
      level,
      message,
    });
    if (job.logs.length > 100) {
      job.logs.shift(); // retain last 100 logs
    }
  }

  private async sleepWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
    if (ms <= 0) return true;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        resolve(true);
      }, ms);

      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve(false);
        },
        { once: true }
      );
    });
  }

  /**
   * Core asynchronous execution loop.
   */
  private async runCampaign(campaignId: string) {
    const job = this.activeJobs.get(campaignId);
    const options = this.jobOptions.get(campaignId);
    if (!job || !options) return;

    job.status = "running";
    job.updatedAt = new Date().toISOString();
    await this.syncCampaignState(job);

    const controller = new AbortController();
    this.abortControllers.set(campaignId, controller);

    const settings = leadsStore.getSettings();
    let attachment = options.attachmentId ? resolveAttachment(options.attachmentId) : null;

    let attempts = job.sentCount + job.failedCount + job.bouncedCount + job.simulatedCount;

    for (let i = job.currentLeadIndex; i < options.leadIds.length; i++) {
      if (job.status !== "running") break;

      const leadId = options.leadIds[i];
      job.currentLeadIndex = i;

      // 1. Fetch fresh lead record
      const lead = await this.resolveLead(options.workspaceId, leadId);
      if (!lead) {
        this.addLog(campaignId, "warn", `Lead ${leadId} no longer exists, skipping.`);
        continue;
      }

      if (!lead.email || !lead.email.trim()) {
        this.addLog(campaignId, "warn", `Lead ${lead.company} has no email address, skipping.`);
        continue;
      }

      job.currentLeadEmail = lead.email;
      job.currentLeadCompany = lead.company;
      job.updatedAt = new Date().toISOString();

      // 2. Suppression check
      if (leadsStore.isSuppressed(options.workspaceId, lead.email)) {
        this.addLog(campaignId, "info", `Skipping suppressed recipient: ${lead.email}`);
        continue;
      }

      // 3. Uncontacted safeguard
      if (options.sendConfig.skipAlreadyContacted && lead.emailStatus === "sent") {
        this.addLog(campaignId, "info", `Skipping already-contacted recipient: ${lead.email}`);
        continue;
      }

      // 4. Daily budget check
      const budget = await getDailySendBudget(options.workspaceId);
      if (budget.remainingToday <= 0) {
        this.addLog(
          campaignId,
          "warn",
          `Daily sending limit reached (${budget.sentToday}/${budget.allowedToday} sent today). Pausing campaign.`
        );
        job.status = "paused";
        await this.syncCampaignState(job);
        break;
      }

      // 5. Inter-message delay (except in test mode)
      if (i > 0 && process.env.NODE_ENV !== "test") {
        const minD = options.sendConfig.delayMin ?? options.sendConfig.delayMinSeconds ?? 60;
        const maxD = Math.max(minD, options.sendConfig.delayMax ?? options.sendConfig.delayMaxSeconds ?? 180);
        const delaySec = Math.floor(Math.random() * (maxD - minD + 1)) + minD;
        this.addLog(campaignId, "info", `Waiting ${delaySec}s before sending to ${lead.email}...`);
        const ok = await this.sleepWithAbort(delaySec * 1000, controller.signal);
        if (!ok || job.status !== "running") break;
      }

      // 6. Build and Dispatch Email with retry on transient failures
      attempts++;
      let dispatchSuccess = false;
      let lastDispatchError: any = null;

      for (let retry = 0; retry <= 2; retry++) {
        if (job.status !== "running") break;

        try {
          const rawMime = await gmail.buildRfc2822Message({
            toEmail: lead.email,
            toName: lead.contactName,
            companyName: lead.company,
            product: options.product,
            country: lead.country,
            state: lead.state,
            subjectTemplate: options.subject,
            bodyTemplate: options.bodyTemplate,
            attachmentPath: attachment?.filePath,
            attachmentFilename: attachment?.filename,
            workspaceId: options.workspaceId,
            senderName: settings.senderName,
            senderEmail: settings.senderEmail,
            senderAddress: settings.senderAddress,
          });

          const result = await gmail.sendEmail(rawMime);

          if (result.simulated) {
            job.simulatedCount++;
            await recordSendLog({
              workspaceId: options.workspaceId,
              campaignId,
              leadId: lead.id,
              toEmail: lead.email,
              status: "simulated",
            });
            this.addLog(campaignId, "info", `[DRY RUN] Simulated dispatch to ${lead.email}`);
          } else {
            job.sentCount++;
            await recordSendLog({
              workspaceId: options.workspaceId,
              campaignId,
              leadId: lead.id,
              toEmail: lead.email,
              status: "sent",
            });
            await this.markLeadSent(options.workspaceId, lead.id);
            this.addLog(campaignId, "info", `Dispatched email to ${lead.email} (${lead.company})`);
          }

          dispatchSuccess = true;
          break; // success, break retry loop
        } catch (err: any) {
          lastDispatchError = err;
          const classification = classifySmtpError(err);

          if (classification.category === "AUTH" || classification.category === "QUOTA" || classification.category === "TLS") {
            this.addLog(campaignId, "error", `${classification.category} failure: ${classification.message}`);
            await recordSendLog({
              workspaceId: options.workspaceId,
              campaignId,
              leadId: lead.id,
              toEmail: lead.email,
              status: "failed",
              errorCode: classification.category,
              errorMessage: classification.message,
            });
            job.status = "paused";
            job.lastError = classification.message;
            await this.syncCampaignState(job);
            return; // pause immediately
          }

          if (classification.category === "HARD_BOUNCE") {
            this.addLog(campaignId, "warn", `Hard bounce for ${lead.email}: ${classification.message}`);
            job.bouncedCount++;
            await recordSendLog({
              workspaceId: options.workspaceId,
              campaignId,
              leadId: lead.id,
              toEmail: lead.email,
              status: "bounced",
              errorCode: "HARD_BOUNCE",
              errorMessage: classification.message,
            });
            await this.markLeadBounced(options.workspaceId, lead.id, lead.email);
            break; // do not retry bounces
          }

          if (classification.category === "TRANSIENT" && retry < 2) {
            const backoffMs = (retry + 1) * 300;
            this.addLog(campaignId, "warn", `Transient error sending to ${lead.email}, retrying in ${backoffMs}ms...`);
            const ok = await this.sleepWithAbort(backoffMs, controller.signal);
            if (!ok) break;
            continue;
          }

          // Otherwise fatal for this lead
          break;
        }
      }

      if (!dispatchSuccess && lastDispatchError) {
        job.failedCount++;
        job.lastError = lastDispatchError.message;
        await recordSendLog({
          workspaceId: options.workspaceId,
          campaignId,
          leadId: lead.id,
          toEmail: lead.email,
          status: "failed",
          errorMessage: lastDispatchError.message,
        });
      }

      // 7. Auto-stop on high bounce rate (>5% after at least 3 attempts)
      if (options.sendConfig.autoStopBounce !== false && attempts >= 3) {
        const bounceRatePct = (job.bouncedCount / attempts) * 100;
        if (bounceRatePct > (settings.bounceThresholdPct || 5.0)) {
          this.addLog(
            campaignId,
            "warn",
            `Bounce threshold exceeded (${bounceRatePct.toFixed(1)}% > 5%). Pausing campaign.`
          );
          job.status = "paused";
          await this.syncCampaignState(job);
          break;
        }
      }

      await this.syncCampaignState(job);
    }

    if (job.status === "running") {
      job.status = "completed";
      job.finishedAt = new Date().toISOString();
      this.addLog(campaignId, "info", `Campaign completed. Dispatched: ${job.sentCount}, Bounced: ${job.bouncedCount}, Failed: ${job.failedCount}`);
    }

    await this.syncCampaignState(job);
  }

  private async resolveLead(workspaceId: string, leadId: string): Promise<StoredLead | null> {
    if (process.env.DATABASE_URL) {
      try {
        const dbLead = await prisma.lead.findUnique({ where: { id: leadId } });
        if (dbLead) {
          return {
            id: dbLead.id,
            workspaceId,
            company: dbLead.company,
            domain: dbLead.domain || "",
            website: dbLead.website || "",
            contactName: dbLead.contactName || undefined,
            contactTitle: dbLead.contactTitle || undefined,
            email: dbLead.email || "",
            emailLower: dbLead.emailLower || dbLead.email?.toLowerCase() || "",
            phone: dbLead.phone || "",
            country: dbLead.country,
            state: dbLead.state || undefined,
            city: dbLead.city || undefined,
            address: dbLead.address || undefined,
            source: dbLead.source,
            sourceRef: dbLead.sourceRef || undefined,
            buyerType: dbLead.buyerType,
            emailStatus: dbLead.emailStatus as any,
            emailValid: dbLead.emailValid,
            emailValidationReason: dbLead.emailValidationReason || undefined,
            aiClass: dbLead.aiClass as any,
            aiConfidence: dbLead.aiConfidence,
            aiReasoning: dbLead.aiReasoning || undefined,
            pipelineStage: dbLead.pipelineStage as any,
            optedOut: dbLead.optedOut,
            called: dbLead.called,
            callNotes: dbLead.callNotes || undefined,
            notes: dbLead.notes || undefined,
            createdAt: dbLead.createdAt.toISOString(),
            updatedAt: dbLead.updatedAt.toISOString(),
            isDeleted: false,
          };
        }
      } catch {}
    }

    const { leads } = leadsStore.listLeads(workspaceId, { limit: 1000 });
    return leads.find((l) => l.id === leadId) || null;
  }

  private async markLeadSent(workspaceId: string, leadId: string) {
    leadsStore.updateLead(leadId, workspaceId, { emailStatus: "sent" });
    if (process.env.DATABASE_URL) {
      try {
        await prisma.lead.update({
          where: { id: leadId },
          data: { emailStatus: "sent" },
        });
      } catch {}
    }
  }

  private async markLeadBounced(workspaceId: string, leadId: string, email: string) {
    leadsStore.updateLead(leadId, workspaceId, { emailStatus: "bounced" });
    leadsStore.addSuppression(workspaceId, email, "bounced");
    if (process.env.DATABASE_URL) {
      try {
        await prisma.lead.update({
          where: { id: leadId },
          data: { emailStatus: "bounced" },
        });
        await prisma.suppression.upsert({
          where: { emailOrDomain: email.toLowerCase() },
          create: { emailOrDomain: email.toLowerCase(), reason: "bounced" },
          update: { reason: "bounced" },
        });
      } catch {}
    }
  }

  private async syncCampaignState(job: CampaignProgress) {
    job.updatedAt = new Date().toISOString();

    // Update in-memory leadsStore
    const campaigns = leadsStore.listCampaigns(job.workspaceId);
    const memCamp = campaigns.find((c) => c.id === job.campaignId);
    if (memCamp) {
      memCamp.status = job.status === "running" ? "active" : (job.status as any);
      memCamp.sent = job.sentCount;
      memCamp.bounced = job.bouncedCount;
    }

    // Update Prisma
    if (process.env.DATABASE_URL) {
      try {
        await prisma.campaign.update({
          where: { id: job.campaignId },
          data: {
            status: job.status === "running" ? "active" : job.status,
            sentToday: job.sentCount,
            totalSent: job.sentCount,
            bounceCount: job.bouncedCount,
          },
        });
      } catch {}
    }
  }
}

declare global {
  var campaignRunner: CampaignRunner | undefined;
}

export const campaignRunner = global.campaignRunner || new CampaignRunner();
if (process.env.NODE_ENV !== "production") {
  global.campaignRunner = campaignRunner;
}
