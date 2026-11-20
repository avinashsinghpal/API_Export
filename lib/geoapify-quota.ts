import { prisma } from "./db";
import { DiscoverySearchInput } from "./validations";
import { getBuyerTypeConfig, MAX_KEYWORDS_PER_BUYER_TYPE } from "./buyer-type-map";
import { getCachedQuery } from "./query-cache";

export function getCurrentDay(): string {
  return new Date().toISOString().slice(0, 10); // e.g. "2026-11-20"
}

export function getDailyGeoapifyLimit(): number {
  const envLimit = process.env.GEOAPIFY_DAILY_CREDIT_LIMIT;
  if (envLimit) {
    const parsed = parseInt(envLimit, 10);
    if (!isNaN(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return 2500; // default leaving headroom below 3,000 free tier
}

export async function getGeoapifyDailyUsage(day = getCurrentDay()): Promise<number> {
  if (!process.env.DATABASE_URL) {
    return 0;
  }
  try {
    const record = await prisma.apiUsage.findUnique({
      where: {
        provider_month: {
          provider: "geoapify",
          month: day,
        },
      },
    });
    return record?.requestCount || 0;
  } catch {
    return 0;
  }
}

export async function incrementGeoapifyUsage(count = 1, day = getCurrentDay()): Promise<number> {
  if (!process.env.DATABASE_URL) {
    return count;
  }
  try {
    const updated = await prisma.apiUsage.upsert({
      where: {
        provider_month: {
          provider: "geoapify",
          month: day,
        },
      },
      update: {
        requestCount: { increment: count },
      },
      create: {
        provider: "geoapify",
        month: day,
        requestCount: count,
      },
    });
    return updated.requestCount;
  } catch (err) {
    console.error("Failed to increment Geoapify usage:", err);
    return count;
  }
}

export async function getGeoapifyBudgetStatus(day = getCurrentDay()): Promise<{
  limit: number;
  used: number;
  remaining: number;
  resetsAt: string;
}> {
  const limit = getDailyGeoapifyLimit();
  const used = await getGeoapifyDailyUsage(day);
  const remaining = Math.max(0, limit - used);

  // Resets at midnight UTC tomorrow
  const now = new Date();
  const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));

  return {
    limit,
    used,
    remaining,
    resetsAt: tomorrow.toISOString(),
  };
}

export async function checkGeoapifyBudget(neededRequests = 1): Promise<{
  allowed: boolean;
  limit: number;
  used: number;
  remaining: number;
  needed: number;
  message?: string;
}> {
  const status = await getGeoapifyBudgetStatus();

  if (status.used + neededRequests > status.limit) {
    return {
      allowed: false,
      limit: status.limit,
      used: status.used,
      remaining: status.remaining,
      needed: neededRequests,
      message: `Geoapify daily credit budget exceeded: ${status.used}/${status.limit} credits used today. This run requires ~${neededRequests} credits, but only ${status.remaining} remaining. Try fewer cities/keywords or wait for daily reset at ${status.resetsAt}.`,
    };
  }

  return {
    allowed: true,
    limit: status.limit,
    used: status.used,
    remaining: status.remaining,
    needed: neededRequests,
  };
}

export async function estimateGeoapifyRequests(
  input: DiscoverySearchInput
): Promise<{
  totalEstimatedRequests: number;
  uncachedGeocodes: number;
  cachedGeocodes: number;
  placesRequests: number;
}> {
  // 1. Resolve cities
  const cities: string[] = [];
  if (input.cities && input.cities.length > 0) {
    for (const c of input.cities) {
      if (c.trim()) cities.push(c.trim());
    }
  } else if (input.city || input.state) {
    cities.push([input.city, input.state, input.country || "United States"].filter(Boolean).join(", "));
  } else {
    cities.push(input.country || "United States");
  }

  let uncachedGeocodes = 0;
  let cachedGeocodes = 0;

  for (const loc of cities) {
    const cacheKey = `geoapify:geocode:${loc.toLowerCase().trim()}`;
    const cached = await getCachedQuery(cacheKey);
    if (cached) {
      cachedGeocodes++;
    } else {
      uncachedGeocodes++;
    }
  }

  // 2. Count places requests per city * buyerType keywords
  const buyerTypes = input.buyerTypes && input.buyerTypes.length > 0
    ? input.buyerTypes
    : ["Wholesalers", "Showrooms", "Importers"];

  let placesRequestsPerCity = 0;
  for (const bt of buyerTypes) {
    const config = getBuyerTypeConfig(bt);
    const keywords = config.nameKeywords.slice(0, MAX_KEYWORDS_PER_BUYER_TYPE);
    placesRequestsPerCity += keywords.length > 0 ? keywords.length : 1;
  }

  const placesRequests = placesRequestsPerCity * cities.length;
  const totalEstimatedRequests = uncachedGeocodes + placesRequests;

  return {
    totalEstimatedRequests,
    uncachedGeocodes,
    cachedGeocodes,
    placesRequests,
  };
}
