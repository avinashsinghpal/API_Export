import { prisma } from "./db";
import { leadsStore } from "./leads-store";
import { logger } from "./logger";

export const ABSOLUTE_MAX_DAILY_LIMIT = 400;
export const DEFAULT_SMTP_DAILY_LIMIT = 100;

export interface WarmupCeilingResult {
  ceiling: number;
  dayNumber: number | null;
  isWarmupActive: boolean;
}

export interface DailySendBudgetResult {
  allowedToday: number;
  sentToday: number;
  remainingToday: number;
  warmupDay: number | null;
  isWarmup: boolean;
}

export interface SendLogEntry {
  id?: string;
  workspaceId?: string;
  campaignId?: string;
  leadId?: string;
  toEmail: string;
  status: "sent" | "failed" | "bounced" | "simulated";
  errorCode?: string;
  errorMessage?: string;
  createdAt?: Date;
}

// In-memory fallback / testing buffer
const inMemorySendLogs: Array<{
  id: string;
  workspaceId: string;
  campaignId?: string | null;
  leadId?: string | null;
  toEmail: string;
  status: string;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt: Date;
}> = [];

export function clearSendLogsForTesting() {
  inMemorySendLogs.length = 0;
}

/**
 * Calculates warm-up daily email limit ceiling based on days elapsed since first real send.
 * Schedule:
 * - Days 1–3: 10 emails/day
 * - Days 4–7: 20 emails/day
 * - Days 8–14: 30 emails/day
 * - Day 15+: capped by min(configuredLimit, 400)
 */
export function calculateWarmupCeiling(
  firstSendDate: Date | null,
  now: Date = new Date(),
  isWarmupEnabled: boolean = true,
  configuredLimit: number = DEFAULT_SMTP_DAILY_LIMIT
): WarmupCeilingResult {
  const safeCap = Math.max(1, Math.min(configuredLimit, ABSOLUTE_MAX_DAILY_LIMIT));

  if (!isWarmupEnabled) {
    return {
      ceiling: safeCap,
      dayNumber: null,
      isWarmupActive: false,
    };
  }

  if (!firstSendDate) {
    return {
      ceiling: Math.min(10, safeCap),
      dayNumber: 1,
      isWarmupActive: true,
    };
  }

  const diffMs = now.getTime() - firstSendDate.getTime();
  let dayNumber = Math.floor(diffMs / (1000 * 60 * 60 * 24)) + 1;
  if (dayNumber < 1) dayNumber = 1;

  if (dayNumber <= 3) {
    return {
      ceiling: Math.min(10, safeCap),
      dayNumber,
      isWarmupActive: true,
    };
  }

  if (dayNumber <= 7) {
    return {
      ceiling: Math.min(20, safeCap),
      dayNumber,
      isWarmupActive: true,
    };
  }

  if (dayNumber <= 14) {
    return {
      ceiling: Math.min(30, safeCap),
      dayNumber,
      isWarmupActive: true,
    };
  }

  return {
    ceiling: safeCap,
    dayNumber,
    isWarmupActive: false,
  };
}

/**
 * Retrieves the timestamp of the first successful email sent in the workspace.
 */
export async function getFirstSendDate(
  workspaceId: string = "default-workspace"
): Promise<Date | null> {
  if (process.env.DATABASE_URL) {
    try {
      const record = await prisma.sendLog.findFirst({
        where: {
          workspaceId,
          status: "sent",
        },
        orderBy: { createdAt: "asc" },
      });
      if (record) return record.createdAt;
    } catch (err: any) {
      logger.warn({ error: err.message }, "Prisma sendLog query failed, using in-memory fallback");
    }
  }

  const memRecord = inMemorySendLogs
    .filter((l) => l.workspaceId === workspaceId && l.status === "sent")
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];

  return memRecord?.createdAt ?? null;
}

/**
 * Counts successful emails dispatched in the rolling 24-hour window.
 */
export async function getSentCountLast24Hours(
  workspaceId: string = "default-workspace",
  now: Date = new Date()
): Promise<number> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  if (process.env.DATABASE_URL) {
    try {
      return await prisma.sendLog.count({
        where: {
          workspaceId,
          status: "sent",
          createdAt: { gte: since },
        },
      });
    } catch (err: any) {
      logger.warn({ error: err.message }, "Prisma sendLog count failed, using in-memory fallback");
    }
  }

  return inMemorySendLogs.filter(
    (l) => l.workspaceId === workspaceId && l.status === "sent" && l.createdAt >= since
  ).length;
}

/**
 * Returns daily send budget taking into account rolling 24h sends, warm-up schedule, and hard limits.
 */
export async function getDailySendBudget(
  workspaceId: string = "default-workspace",
  now: Date = new Date()
): Promise<DailySendBudgetResult> {
  const envLimit = process.env.SMTP_DAILY_LIMIT
    ? parseInt(process.env.SMTP_DAILY_LIMIT, 10)
    : DEFAULT_SMTP_DAILY_LIMIT;

  let settingsCap = DEFAULT_SMTP_DAILY_LIMIT;
  let warmUpMode = true;

  try {
    const settings = leadsStore.getSettings();
    if (typeof settings?.dailyCap === "number" && !isNaN(settings.dailyCap)) {
      settingsCap = settings.dailyCap;
    }
    if (typeof settings?.warmUpMode === "boolean") {
      warmUpMode = settings.warmUpMode;
    }
  } catch {}

  const effectiveConfiguredLimit = Math.min(envLimit, settingsCap, ABSOLUTE_MAX_DAILY_LIMIT);
  const isWarmupEnabled = process.env.SMTP_WARMUP !== "false" && warmUpMode !== false;

  const firstSendDate = await getFirstSendDate(workspaceId);
  const sentToday = await getSentCountLast24Hours(workspaceId, now);

  const warmup = calculateWarmupCeiling(
    firstSendDate,
    now,
    isWarmupEnabled,
    effectiveConfiguredLimit
  );

  const allowedToday = warmup.ceiling;
  const remainingToday = Math.max(0, allowedToday - sentToday);

  return {
    allowedToday,
    sentToday,
    remainingToday,
    warmupDay: warmup.dayNumber,
    isWarmup: warmup.isWarmupActive,
  };
}

/**
 * Records an entry into the SendLog table and in-memory audit log.
 */
export async function recordSendLog(entry: SendLogEntry): Promise<{ id: string }> {
  const workspaceId = entry.workspaceId || "default-workspace";
  const createdAt = entry.createdAt || new Date();
  const id = entry.id || `sendlog-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const inMemItem = {
    id,
    workspaceId,
    campaignId: entry.campaignId || null,
    leadId: entry.leadId || null,
    toEmail: entry.toEmail,
    status: entry.status,
    errorCode: entry.errorCode || null,
    errorMessage: entry.errorMessage || null,
    createdAt,
  };
  inMemorySendLogs.push(inMemItem);

  if (process.env.DATABASE_URL) {
    try {
      const created = await prisma.sendLog.create({
        data: {
          id,
          workspaceId,
          campaignId: entry.campaignId,
          leadId: entry.leadId,
          toEmail: entry.toEmail,
          status: entry.status,
          errorCode: entry.errorCode,
          errorMessage: entry.errorMessage,
          createdAt,
        },
      });
      return { id: created.id };
    } catch (err: any) {
      logger.warn({ error: err.message }, "Prisma sendLog create failed");
    }
  }

  return { id };
}
