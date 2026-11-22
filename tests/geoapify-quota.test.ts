import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  getCurrentDay,
  getDailyGeoapifyLimit,
  getGeoapifyDailyUsage,
  getGeoapifyBudgetStatus,
  checkGeoapifyBudget,
  estimateGeoapifyRequests,
} from "@/lib/geoapify-quota";
import { setCachedQuery } from "@/lib/query-cache";

describe("Geoapify Credit Budgeting (Task 4)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("formats current day as YYYY-MM-DD", () => {
    const day = getCurrentDay();
    expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const now = new Date();
    expect(day.startsWith(now.getFullYear().toString())).toBe(true);
  });

  it("respects GEOAPIFY_DAILY_CREDIT_LIMIT with 2500 default", () => {
    delete process.env.GEOAPIFY_DAILY_CREDIT_LIMIT;
    expect(getDailyGeoapifyLimit()).toBe(2500);

    process.env.GEOAPIFY_DAILY_CREDIT_LIMIT = "1800";
    expect(getDailyGeoapifyLimit()).toBe(1800);
  });

  it("computes accurate request estimate for single city and uncached geocodes", async () => {
    const input = {
      product: "Singing Bowls",
      city: `Portland-${Date.now()}`,
      state: "Oregon",
      country: "United States",
      buyerTypes: ["Wholesalers", "Showrooms"],
      providers: ["geoapify"],
      resultCap: 20,
    };

    const estimate = await estimateGeoapifyRequests(input);
    // Uncached geocode: 1
    // Wholesalers (2 keywords) + Showrooms (2 keywords) = 4 places requests
    expect(estimate.uncachedGeocodes).toBe(1);
    expect(estimate.placesRequests).toBe(4);
    expect(estimate.totalEstimatedRequests).toBe(5);
  });

  it("treats cached geocodes as 0 cost in request estimate", async () => {
    const locationStr = "Denver, Colorado, United States";
    const cacheKey = `geoapify:geocode:${locationStr.toLowerCase().trim()}`;
    await setCachedQuery(cacheKey, { place_id: "cached_denver" });

    const input = {
      product: "Singing Bowls",
      city: "Denver",
      state: "Colorado",
      country: "United States",
      buyerTypes: ["Wholesalers"],
      providers: ["geoapify"],
      resultCap: 20,
    };

    const estimate = await estimateGeoapifyRequests(input);
    expect(estimate.cachedGeocodes).toBe(1);
    expect(estimate.uncachedGeocodes).toBe(0);
    // 2 keywords for wholesalers -> 2 places requests
    expect(estimate.totalEstimatedRequests).toBe(2);
  });

  it("multi-city request estimate scales places requests linearly", async () => {
    const input = {
      product: "Singing Bowls",
      cities: ["Austin, Texas", "Dallas, Texas"],
      country: "United States",
      buyerTypes: ["Wholesalers"], // 2 keywords
      providers: ["geoapify"],
      resultCap: 20,
    };

    const estimate = await estimateGeoapifyRequests(input);
    // 2 cities * 2 keywords = 4 places requests
    expect(estimate.placesRequests).toBe(4);
  });

  it("refuses with clear message when request exceeds remaining budget", async () => {
    process.env.GEOAPIFY_DAILY_CREDIT_LIMIT = "10";

    const check = await checkGeoapifyBudget(25);
    expect(check.allowed).toBe(false);
    expect(check.message).toContain("Geoapify daily credit budget exceeded");
    expect(check.message).toContain("Try fewer cities/keywords");
  });
});
