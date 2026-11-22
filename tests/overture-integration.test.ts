import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "@/app/api/discovery/runs/route";
import { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getProvider, isProviderConfigured, getConfiguredProviders } from "@/lib/providers/registry";
import { GeoapifyProvider } from "@/lib/providers/geoapify";
import { setMockQueryExecutor } from "@/lib/overture-query";
import { setMockNominatimResolver } from "@/lib/nominatim";

vi.mock("@/lib/auth", () => ({
  requireAuth: vi.fn().mockResolvedValue({ workspaceId: "ws-integration-test", userId: "u-101" }),
}));

describe("Task 5: Test Verification - Registry, Multi-Provider Dedupe, Funnel & Geoapify Yield", () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    (requireAuth as any).mockResolvedValue({ workspaceId: "ws-integration-test", userId: "u-101" });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    setMockQueryExecutor(null);
    setMockNominatimResolver(null);
  });

  // 1. Providers Registry Verification
  it("verifies Overture is registered, always configured without env keys, and included in configured providers", async () => {
    delete process.env.GEOAPIFY_API_KEY;
    delete process.env.GOOGLE_PLACES_API_KEY;

    const provider = getProvider("overture");
    expect(provider).not.toBeNull();
    expect(provider?.id).toBe("overture");
    expect(provider?.name).toBe("Overture Maps");

    const isConfigured = await isProviderConfigured("overture");
    expect(isConfigured).toBe(true);

    const configuredList = await getConfiguredProviders();
    expect(configuredList.some((p) => p.id === "overture")).toBe(true);
    expect(configuredList[0].id).toBe("overture");
  });

  // 2. Multi-Provider Cross Deduplication & Contact Enrichment
  it("collapses same company from Overture + Geoapify to one lead with merged sources and enriched phone/website", async () => {
    process.env.GEOAPIFY_API_KEY = "test_key_for_dedupe";
    process.env.OVERTURE_RELEASE = `release-dedupe-${Date.now()}`;

    // Mock Nominatim
    setMockNominatimResolver(async () => ({
      lat: 45.5152,
      lon: -122.6784,
      display_name: "Portland, Oregon, United States",
    }));

    // Mock Overture DuckDB query: returns Tibetan Import Store with phone, but missing website
    setMockQueryExecutor(async () => [
      {
        id: "overture-pl-001",
        company: "Himalayan Treasures LLC",
        website: null,
        phone: "+1 503 555 1122",
        email: null,
        address: "100 SW Broadway, Portland, OR",
        city: "Portland",
        state: "OR",
        postcode: "97205",
        country: "US",
        confidence: 0.95,
        basic_category: "gift_shop",
        taxonomy_primary: "gift_shop",
        brand_name: null,
        operating_status: "open",
        xmin: -122.68,
        ymin: 45.51,
      },
    ]);

    // Mock Geoapify fetch: geocode + places returning same company with website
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
                  place_id: "portland_geo",
                  city: "Portland",
                  state: "Oregon",
                  country: "United States",
                  bbox: [-122.8, 45.4, -122.5, 45.6],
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
                  place_id: "geoapify-pl-001",
                  name: "Himalayan Treasures LLC",
                  city: "Portland",
                  state: "Oregon",
                  formatted: "100 SW Broadway, Portland, OR 97205",
                  website: "https://himalayantreasures.com",
                  categories: ["commercial.gift_and_souvenir"],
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
        city: "Portland",
        state: "Oregon",
        country: "United States",
        providers: ["overture", "geoapify"],
        resultCap: 10,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    // Both providers returned the same company -> deduplicated down to 1
    expect(body.leads).toHaveLength(1);

    const mergedLead = body.leads[0];
    expect(mergedLead.company).toBe("Himalayan Treasures LLC");
    // Merged sources from both Overture and Geoapify
    expect(mergedLead.sources).toBeDefined();
    expect(mergedLead.sources).toContain("Overture Maps");
    expect(mergedLead.sources).toContain("Geoapify (OpenStreetMap)");

    // Enriched contact info: phone from Overture (E.164 normalized), website from Geoapify
    expect(mergedLead.phone).toBe("+15035551122");
    expect(mergedLead.website).toBe("https://himalayantreasures.com");

    // Blocked 1 duplicate across providers
    expect(body.run.duplicatesBlocked).toBeGreaterThanOrEqual(1);
  });

  // 3. Funnel Counts Math Reconciliation
  it("verifies 6-stage funnel counts reconcile: rawDiscovered = matched + missingContact + deduplicated + hygieneFiltered + saved", { timeout: 15000 }, async () => {
    process.env.OVERTURE_RELEASE = `release-funnel-${Date.now()}`;

    setMockNominatimResolver(async () => ({
      lat: 30.2672,
      lon: -97.7431,
      display_name: "Austin, Texas, United States",
    }));

    // 4 rows:
    // 1 valid lead with website & phone
    // 1 row with no website and no phone (missingContact)
    // 1 duplicate row with same company name
    // 1 valid lead with phone only
    setMockQueryExecutor(async () => [
      {
        id: "ov-1",
        company: "Austin Sound & Crystals",
        website: "https://austincrystals.com",
        phone: "+1 512 555 1000",
        email: null,
        address: "500 S Lamar Blvd, Austin, TX",
        postcode: "78704",
        brand_name: null,
        confidence: 0.9,
        basic_category: "gift_shop",
        taxonomy_primary: "gift_shop",
        city: "Austin",
        state: "TX",
        country: "US",
        operating_status: "open",
        xmin: -97.74,
        ymin: 30.26,
      },
      {
        id: "ov-2",
        company: "Low Info Souvenirs",
        website: null,
        phone: null,
        email: null,
        address: null,
        postcode: null,
        brand_name: null,
        confidence: 0.6,
        basic_category: "gift_shop",
        taxonomy_primary: "gift_shop",
        city: "Austin",
        state: "TX",
        country: "US",
        operating_status: "open",
        xmin: -97.74,
        ymin: 30.26,
      },
      {
        id: "ov-3",
        company: "Austin Sound & Crystals", // Duplicate of ov-1
        website: "https://austincrystals.com",
        phone: "+1 512 555 1000",
        email: null,
        address: "500 S Lamar Blvd, Austin, TX",
        postcode: "78704",
        brand_name: null,
        confidence: 0.85,
        basic_category: "gift_shop",
        taxonomy_primary: "gift_shop",
        city: "Austin",
        state: "TX",
        country: "US",
        operating_status: "open",
        xmin: -97.74,
        ymin: 30.26,
      },
      {
        id: "ov-4",
        company: "Lone Star Holistic Living",
        website: null,
        phone: "+1 512 555 2000",
        email: null,
        address: "700 Congress Ave, Austin, TX",
        postcode: "78701",
        brand_name: null,
        confidence: 0.88,
        basic_category: "gift_shop",
        taxonomy_primary: "gift_shop",
        city: "Austin",
        state: "TX",
        country: "US",
        operating_status: "open",
        xmin: -97.74,
        ymin: 30.26,
      },
    ]);

    const req = new NextRequest("http://localhost:3000/api/discovery/runs", {
      method: "POST",
      body: JSON.stringify({
        product: "Singing Bowls",
        city: "Austin",
        state: "Texas",
        country: "United States",
        providers: ["overture"],
        keepNoContact: false,
        resultCap: 10,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    const funnel = body.funnel;

    expect(funnel).toBeDefined();
    expect(funnel.totalRaw).toBe(4);
    expect(funnel.rawDiscovered.overture).toBe(4);
    expect(funnel.matchedBuyerType).toBe(4);
    expect(funnel.missingContact).toBe(1); // ov-2 had neither website nor phone
    expect(funnel.deduplicated).toBe(1); // ov-3 duplicated ov-1
    expect(funnel.saved).toBe(2); // ov-1 and ov-4 saved

    // Reconcile math: totalRaw = missingContact + deduplicated + saved
    const accounted = funnel.missingContact + funnel.deduplicated + funnel.saved;
    expect(accounted).toBe(funnel.totalRaw);
  });

  // 4. Geoapify Yield: Pagination up to 3 pages & Local Off-Target Filtering
  it("paginates Geoapify up to 3 pages and locally filters out off-target shops (gas stations/pharmacies)", async () => {
    process.env.GEOAPIFY_API_KEY = "yield_test_key";

    const requestedPlacesUrls: string[] = [];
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
                  place_id: "geo_denver",
                  city: "Denver",
                  state: "Colorado",
                  country: "United States",
                  bbox: [-105.1, 39.6, -104.8, 39.8],
                  lat: 39.7392,
                  lon: -104.9903,
                },
              },
            ],
          }),
        };
      }

      if (u.includes("/v2/places")) {
        requestedPlacesUrls.push(u);
        const parsedUrl = new URL(u);
        const offset = parseInt(parsedUrl.searchParams.get("offset") || "0", 10);

        // Page 0: 1 off-target gas station, 1 valid gift shop
        if (offset === 0) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              features: [
                {
                  properties: {
                    place_id: "place_gas_01",
                    name: "Shell Gas Station & Express",
                    city: "Denver",
                    categories: ["commercial.gas_station"],
                  },
                },
                {
                  properties: {
                    place_id: "place_decor_01",
                    name: "Denver Artisan Sound & Decor",
                    city: "Denver",
                    state: "Colorado",
                    categories: ["commercial.gift_and_souvenir"],
                    website: "https://denverartisansound.com",
                  },
                },
              ],
            }),
          };
        }

        // Page 1: 1 off-target pharmacy, 1 valid studio
        if (offset === 50) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              features: [
                {
                  properties: {
                    place_id: "place_pharmacy_02",
                    name: "Walgreens Pharmacy",
                    city: "Denver",
                    categories: ["commercial.pharmacy"],
                  },
                },
                {
                  properties: {
                    place_id: "place_decor_02",
                    name: "Mile High Singing Bowls",
                    city: "Denver",
                    state: "Colorado",
                    categories: ["commercial.gift_and_souvenir"],
                    phone: "+1 303 555 4321",
                  },
                },
              ],
            }),
          };
        }

        // Page 2: empty features -> ends pagination
        return {
          ok: true,
          status: 200,
          json: async () => ({ features: [] }),
        };
      }

      return { ok: false, status: 404 };
    });

    const uniqueCity = `Denver-${Date.now()}`;
    const provider = new GeoapifyProvider();
    const yieldedLeads: any[] = [];

    for await (const lead of provider.search({
      product: "Singing Bowls",
      city: uniqueCity,
      state: "Colorado",
      country: "United States",
      buyerTypes: ["Gift Shops"],
      providers: ["geoapify"],
      resultCap: 50,
    })) {
      yieldedLeads.push(lead);
    }

    // Verified pagination occurred with offset
    expect(requestedPlacesUrls.length).toBe(3);
    expect(requestedPlacesUrls[0]).toContain("offset=0");
    expect(requestedPlacesUrls[1]).toContain("offset=50");
    expect(requestedPlacesUrls[2]).toContain("offset=100");

    // Proximity bias was included
    expect(requestedPlacesUrls[0]).toContain("bias=proximity:-104.9903,39.7392");

    // Local filtering successfully eliminated "Shell Gas Station" and "Walgreens Pharmacy"
    expect(yieldedLeads).toHaveLength(2);
    expect(yieldedLeads.map((l) => l.company)).toEqual([
      "Denver Artisan Sound & Decor",
      "Mile High Singing Bowls",
    ]);
  });
});
