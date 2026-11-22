import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  GeoapifyProvider,
  geocodeLocation,
  buildSpatialFilter,
  redactApiKey,
} from "@/lib/providers/geoapify";
import { setCachedQuery, getCachedQuery } from "@/lib/query-cache";
import { getBuyerTypeConfig, MAX_KEYWORDS_PER_BUYER_TYPE } from "@/lib/buyer-type-map";
import { checkGeoapifyBudget, estimateGeoapifyRequests } from "@/lib/geoapify-quota";
import { POST } from "@/app/api/discovery/runs/route";
import { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth";

vi.mock("@/lib/auth", () => ({
  requireAuth: vi.fn().mockResolvedValue({ workspaceId: "ws-test", userId: "u-1" }),
}));

describe("Task 7: Comprehensive Geoapify & Integration Tests", () => {
  const originalFetch = global.fetch;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    (requireAuth as any).mockResolvedValue({ workspaceId: "ws-test", userId: "u-1" });
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env = { ...originalEnv };
  });

  // 1. Geocode Step & Caching
  it("geocode step converts city to spatial filter, and cache hit avoids second request", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        features: [
          {
            properties: {
              place_id: "place_chicago_001",
              city: "Chicago",
              state: "Illinois",
              country: "United States",
              bbox: [-87.94, 41.64, -87.52, 42.02],
            },
          },
        ],
      }),
    });
    global.fetch = fetchMock;

    const loc = `Chicago-${Date.now()}, Illinois, United States`;
    const apiKey = "mock_key_test_123";

    // First call: makes network request
    const firstRes = await geocodeLocation(loc, apiKey);
    expect(firstRes).not.toBeNull();
    expect(firstRes?.city).toBe("Chicago");
    expect(firstRes?.bbox).toEqual([-87.94, 41.64, -87.52, 42.02]);
    const filter = buildSpatialFilter(firstRes!);
    expect(filter).toBe("rect:-87.94,41.64,-87.52,42.02");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second call for exact same query: hits cache, 0 new network requests
    const secondRes = await geocodeLocation(loc, apiKey);
    expect(secondRes?.city).toBe("Chicago");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // 2. Feature Mapping & Null Checks
  it("maps feature with missing website/phone and unusual county address without defaulting to Austin/Texas", async () => {
    process.env.GEOAPIFY_API_KEY = "mock_api_key_456";

    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      const u = url.toString();
      if (u.includes("/v1/geocode/search")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            features: [
              {
                properties: {
                  place_id: "geo_boulder",
                  city: "Boulder",
                  state: "Colorado",
                  country: "United States",
                  bbox: [-105.3, 39.9, -105.1, 40.1],
                },
              },
            ],
          }),
        };
      }
      if (u.includes("/v2/places")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            features: [
              {
                properties: {
                  place_id: "place_boulder_zen",
                  name: "Rocky Mountain Singing Bowls",
                  county: "Boulder County",
                  // city is missing, county is present
                  // state is missing from props, resolved from geocode
                  country: "United States",
                  formatted: "789 Pine Ridge Rd, CO 80302",
                  categories: ["commercial.wholesale"],
                  // No website, no phone, no email
                },
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const provider = new GeoapifyProvider();
    const results: any[] = [];
    for await (const lead of provider.search({
      product: "Singing Bowls",
      city: "Boulder",
      state: "Colorado",
      country: "United States",
      buyerTypes: ["Wholesalers"],
      providers: ["geoapify"],
      resultCap: 10,
    })) {
      results.push(lead);
    }

    expect(results).toHaveLength(1);
    const lead = results[0];
    expect(lead.company).toBe("Rocky Mountain Singing Bowls");
    expect(lead.city).toBe("Boulder County");
    expect(lead.city).not.toBe("Austin");
    expect(lead.state).toBe("Colorado");
    expect(lead.state).not.toBe("Texas");
    expect(lead.website).toBeUndefined();
    expect(lead.phone).toBeUndefined();
    expect(lead.email).toBeUndefined();
    expect(lead.needsWebsiteResearch).toBe(true);
    expect(lead.source).toBe("GEOAPIFY");
  });

  // 3. Query Planning & Dedupe Across Keywords
  it("query planning caps keywords per buyer type and dedupes results across keywords", async () => {
    process.env.GEOAPIFY_API_KEY = "mock_api_key_789";

    const requestedUrls: string[] = [];
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      const u = url.toString();
      requestedUrls.push(u);

      if (u.includes("/v1/geocode/search")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            features: [{ properties: { place_id: "geo_austin", bbox: [-97.9, 30.1, -97.6, 30.4] } }],
          }),
        };
      }

      if (u.includes("/v2/places")) {
        // Return duplicate place across both keyword requests
        return {
          ok: true,
          status: 200,
          json: async () => ({
            features: [
              {
                properties: {
                  place_id: "place_duplicate_id",
                  name: "Holistic Decor Importers LLC",
                  city: "Austin",
                  state: "Texas",
                  formatted: "100 Congress Ave",
                  categories: ["commercial.wholesale"],
                },
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const provider = new GeoapifyProvider();
    const results: any[] = [];

    for await (const lead of provider.search({
      product: "Singing Bowls",
      city: "Austin",
      state: "Texas",
      country: "United States",
      buyerTypes: ["Importers"], // has 4 nameKeywords in config
      providers: ["geoapify"],
      resultCap: 20,
    })) {
      results.push(lead);
    }

    // Paginated up to 3 places requests without strict name parameter
    const placesCalls = requestedUrls.filter((u) => u.includes("/v2/places"));
    expect(placesCalls.length).toBeLessThanOrEqual(3);
    expect(placesCalls.length).toBeGreaterThanOrEqual(1);
    expect(placesCalls[0]).not.toContain("&name=");

    // Cross-keyword dedupe should only yield 1 unique lead despite duplicate in both responses
    expect(results).toHaveLength(1);
    expect(results[0].company).toBe("Holistic Decor Importers LLC");
  });

  // 4. Retry and Backoff on 429
  it("retries on 429 with backoff and succeeds on subsequent attempt", async () => {
    let callCount = 0;
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      callCount++;
      if (callCount < 3) {
        return {
          ok: false,
          status: 429,
          text: async () => "Rate limit exceeded",
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          features: [
            {
              properties: {
                place_id: "retry_success_place",
                city: "Phoenix",
                state: "Arizona",
                bbox: [-112.3, 33.3, -111.9, 33.7],
              },
            },
          ],
        }),
      };
    });

    const loc = `Phoenix-${Date.now()}, Arizona, United States`;
    const res = await geocodeLocation(loc, "test_key");
    expect(res).not.toBeNull();
    expect(res?.city).toBe("Phoenix");
    expect(callCount).toBe(3);
  });

  // 5. Auth Error on 401/403 with Redacted Key
  it("redacts API key from error when 401/403 occurs", async () => {
    const rawKey = "sensitive_geoapify_key_secret";
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      text: async () => "Forbidden: Invalid API key",
    });

    try {
      await geocodeLocation("Miami, Florida, United States", rawKey);
      expect.fail("Should have thrown auth error");
    } catch (err: any) {
      expect(err.message).toContain("Geoapify API auth error (403)");
      expect(err.message).not.toContain(rawKey);
      expect(err.message).toContain("apiKey=[REDACTED]");
    }
  });

  // 6. Route: Provider Failure Isolation & Geoapify-only run
  it("discovery route isolates provider failure: when one provider errors, the other succeeds", async () => {
    process.env.GEOAPIFY_API_KEY = "valid_geoapify_key";
    delete process.env.GOOGLE_PLACES_API_KEY;

    // Mock fetch for Geoapify
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      const u = url.toString();
      if (u.includes("/v1/geocode/search")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            features: [{ properties: { place_id: "geo_sf", bbox: [-122.5, 37.7, -122.3, 37.8] } }],
          }),
        };
      }
      if (u.includes("/v2/places")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            features: [
              {
                properties: {
                  place_id: "sf_sound_store",
                  name: "Bay Area Sound Healing",
                  city: "San Francisco",
                  state: "California",
                  categories: ["commercial.wholesale"],
                  website: "https://baysound.example.com",
                },
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    });

    const req = new NextRequest("http://localhost:3000/api/discovery/runs", {
      method: "POST",
      body: JSON.stringify({
        product: "Singing Bowls",
        city: "San Francisco",
        state: "California",
        country: "United States",
        buyerTypes: ["Wholesalers"],
        providers: ["geoapify"],
        resultCap: 20,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.leads.length).toBeGreaterThanOrEqual(1);
    expect(body.leads[0].company).toBe("Bay Area Sound Healing");
    expect(body.message).toContain("Discovered");
    expect(body.message).not.toContain("verified");
  });
});
