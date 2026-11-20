import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  GeoapifyProvider,
  redactApiKey,
  buildSpatialFilter,
  geocodeLocation,
} from "@/lib/providers/geoapify";

describe("GeoapifyProvider unit tests", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("redacts apiKey query parameter from URLs and messages", () => {
    const raw = "https://api.geoapify.com/v2/places?categories=commercial&apiKey=secret123456&name=yoga";
    const redacted = redactApiKey(raw);
    expect(redacted).not.toContain("secret123456");
    expect(redacted).toContain("apiKey=[REDACTED]");
  });

  it("builds correct spatial filters from GeocodeResult", () => {
    // bbox -> rect:min_lon,min_lat,max_lon,max_lat
    const rectFilter = buildSpatialFilter({
      bbox: [-97.9, 30.1, -97.6, 30.4],
    });
    expect(rectFilter).toBe("rect:-97.9,30.1,-97.6,30.4");

    // place_id -> place:id
    const placeFilter = buildSpatialFilter({
      place_id: "518384918239",
    });
    expect(placeFilter).toBe("place:518384918239");

    // fallback to circle:lon,lat,radius
    const circleFilter = buildSpatialFilter({
      lon: -97.7431,
      lat: 30.2672,
    });
    expect(circleFilter).toBe("circle:-97.7431,30.2672,25000");

    expect(buildSpatialFilter({})).toBeNull();
  });

  it("skips silently when GEOAPIFY_API_KEY is missing", async () => {
    const originalKey = process.env.GEOAPIFY_API_KEY;
    delete process.env.GEOAPIFY_API_KEY;

    try {
      const provider = new GeoapifyProvider();
      const results: any[] = [];
      for await (const lead of provider.search({
        product: "Singing Bowls",
        city: "Seattle",
        state: "Washington",
        country: "United States",
        buyerTypes: ["Wholesaler"],
        providers: ["geoapify"],
        resultCap: 10,
      })) {
        results.push(lead);
      }
      expect(results).toHaveLength(0);
    } finally {
      process.env.GEOAPIFY_API_KEY = originalKey;
    }
  });

  it("correctly parses and maps Geoapify feature without defaulting to Austin/Texas", async () => {
    process.env.GEOAPIFY_API_KEY = "test_geoapify_key";

    // Mock fetch for geocode and places
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      const urlStr = url.toString();
      if (urlStr.includes("/v1/geocode/search")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            features: [
              {
                properties: {
                  place_id: "geo_city_seattle",
                  city: "Seattle",
                  state: "Washington",
                  country: "United States",
                  bbox: [-122.45, 47.49, -122.22, 47.73],
                },
              },
            ],
          }),
        };
      }

      if (urlStr.includes("/v2/places")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            features: [
              {
                properties: {
                  place_id: "place_12345",
                  name: "Seattle Sound & Bowls Co",
                  city: "Seattle",
                  state: "Washington",
                  country: "United States",
                  formatted: "123 Pike St, Seattle, WA 98101",
                  categories: ["commercial.wholesale", "commercial"],
                  datasource: {
                    raw: {
                      phone: "+1 206 555 0199",
                      website: "https://seattlesound.example.com",
                    },
                  },
                  lat: 47.6062,
                  lon: -122.3321,
                },
              },
              {
                properties: {
                  place_id: "place_67890",
                  name: "Northwest Zen Decor",
                  county: "King County",
                  country: "United States",
                  formatted: "456 Pine St, Seattle, WA 98101",
                  categories: ["commercial"],
                  // No website or phone
                },
              },
            ],
          }),
        };
      }

      return { ok: false, status: 404, text: async () => "Not found" };
    }) as any;

    const provider = new GeoapifyProvider();
    const leads: any[] = [];

    for await (const lead of provider.search({
      product: "Singing Bowls",
      city: "Seattle",
      state: "Washington",
      country: "United States",
      buyerTypes: ["Wholesalers"],
      providers: ["geoapify"],
      resultCap: 10,
    })) {
      leads.push(lead);
    }

    expect(leads.length).toBe(2);

    const first = leads[0];
    expect(first.company).toBe("Seattle Sound & Bowls Co");
    expect(first.source).toBe("GEOAPIFY");
    expect(first.city).toBe("Seattle");
    expect(first.state).toBe("Washington");
    expect(first.website).toBe("https://seattlesound.example.com");
    expect(first.phone).toBe("+1 206 555 0199");
    expect(first.sourceRef).toBe("geoapify:place_12345");
    expect(first.needsWebsiteResearch).toBe(false);

    const second = leads[1];
    expect(second.company).toBe("Northwest Zen Decor");
    expect(second.city).toBe("King County");
    expect(second.city).not.toBe("Austin");
    expect(second.state).toBe("Washington"); // resolved from geocode
    expect(second.state).not.toBe("Texas");
    expect(second.website).toBeUndefined();
    expect(second.needsWebsiteResearch).toBe(true);
  });

  it("throws clear auth error on 401 with redacted URL", async () => {
    process.env.GEOAPIFY_API_KEY = "invalid_secret_key";

    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      return {
        ok: false,
        status: 401,
        text: async () => "Unauthorized: API Key invalid",
      };
    }) as any;

    await expect(geocodeLocation("Seattle, WA, United States", "invalid_secret_key")).rejects.toThrow(
      /Geoapify API auth error \(401\)/
    );
  });
});
