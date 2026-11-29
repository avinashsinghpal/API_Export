import { prisma } from "./db";

export function getCurrentMonth(): string {
  return new Date().toISOString().slice(0, 7); // e.g. "2026-11"
}

export function getMonthlyApolloLimit(): number {
  const envLimit = process.env.APOLLO_MONTHLY_CREDIT_LIMIT;
  if (envLimit) {
    const parsed = parseInt(envLimit, 10);
    if (!isNaN(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return 500; // default 500 monthly enrichment credits
}

export async function getApolloMonthlyUsage(month = getCurrentMonth()): Promise<number> {
  if (!process.env.DATABASE_URL) {
    return 0;
  }
  try {
    const record = await prisma.apiUsage.findUnique({
      where: {
        provider_month: {
          provider: "apollo_enrich",
          month,
        },
      },
    });
    return record?.requestCount || 0;
  } catch {
    return 0;
  }
}

export async function incrementApolloUsage(count = 1, month = getCurrentMonth()): Promise<number> {
  if (!process.env.DATABASE_URL) {
    return count;
  }
  try {
    const updated = await prisma.apiUsage.upsert({
      where: {
        provider_month: {
          provider: "apollo_enrich",
          month,
        },
      },
      update: {
        requestCount: { increment: count },
      },
      create: {
        provider: "apollo_enrich",
        month,
        requestCount: count,
      },
    });
    return updated.requestCount;
  } catch (err) {
    console.error("Failed to increment Apollo usage:", err);
    return count;
  }
}

export async function getApolloBudgetStatus(month = getCurrentMonth()): Promise<{
  limit: number;
  used: number;
  remaining: number;
  resetsAt: string;
}> {
  const limit = getMonthlyApolloLimit();
  const used = await getApolloMonthlyUsage(month);
  const remaining = Math.max(0, limit - used);

  const [year, m] = month.split("-").map(Number);
  const nextMonthDate = new Date(Date.UTC(year, m, 1)).toISOString();

  return {
    limit,
    used,
    remaining,
    resetsAt: nextMonthDate,
  };
}

export async function checkApolloBudget(neededCredits = 1): Promise<{
  allowed: boolean;
  limit: number;
  used: number;
  remaining: number;
  needed: number;
  message?: string;
}> {
  const status = await getApolloBudgetStatus();

  if (status.used + neededCredits > status.limit) {
    return {
      allowed: false,
      limit: status.limit,
      used: status.used,
      remaining: status.remaining,
      needed: neededCredits,
      message: `Apollo monthly credit limit reached: ${status.used}/${status.limit} credits used. Needed ${neededCredits} credits, but only ${status.remaining} remaining. Increase APOLLO_MONTHLY_CREDIT_LIMIT or retry next billing cycle (${status.resetsAt.slice(0, 10)}).`,
    };
  }

  return {
    allowed: true,
    limit: status.limit,
    used: status.used,
    remaining: status.remaining,
    needed: neededCredits,
  };
}
