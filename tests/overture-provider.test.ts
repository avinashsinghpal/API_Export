import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  buildOvertureSql,
  setMockQueryExecutor,
  resolveOvertureRelease,
  DEFAULT_OVERTURE_RELEASE,
  OvertureRawRow,
} from "../lib/overture-query";
import {
  mapOvertureRowToLead,
  normalizeWebsiteUrl,
  OvertureProvider,
} from "../lib/providers/overture";
import {
  getAllConfiguredOvertureTaxonomies,
  getOvertureBuyerTypeConfig,
} from "../lib/buyer-type-map";
import { calculateBoundingBox, setMockNominatimResolver } from "../lib/nominatim";
import overtureFixture from "./fixtures/overture-categories.json";

describe("Task 1: Overture Maps Provider & Query Builder", () => {
  beforeEach(() => {
    setMockQueryExecutor(null);
    setMockNominatimResolver(async (query: string) => {
      if (query.includes("Portland")) {
        return { lat: 45.5152, lon: -122.6784, city: "Portland", state: "OR", country: "United States" };
      }
      if (query.includes("Seattle")) {
        return { lat: 47.6062, lon: -122.3321, city: "Seattle", state: "WA", country: "United States" };
      }
      return null;
    });
    process.env.OVERTURE_RELEASE = `test-release-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    delete process.env.GEOAPIFY_API_KEY;
  });

  describe("Taxonomy validity against official Overture catalog fixture", () => {
    it("verifies that all configured taxonomies and basic categories exist in the official fixture", () => {
      const validCategories = new Set(overtureFixture.categories);
      const configuredCategories = getAllConfiguredOvertureTaxonomies();

      expect(configuredCategories.length).toBeGreaterThan(10);

      const invalid = configuredCategories.filter((cat) => !validCategories.has(cat));
      expect(invalid).toEqual([]);
    });

    it("returns correct Overture taxonomies and nameRegex for key buyer types", () => {
      const wholesalers = getOvertureBuyerTypeConfig("Wholesalers");
      expect(wholesalers.taxonomies).toContain("wholesaler");
      expect(wholesalers.nameRegex).toContain("wholesale");

      const giftShops = getOvertureBuyerTypeConfig("Gift Shops");
      expect(giftShops.taxonomies).toContain("gift_shop");

      const yoga = getOvertureBuyerTypeConfig("Yoga Studios");
      expect(yoga.taxonomies).toContain("yoga_studio");
    });
  });

  describe("Bounding Box math from centroid and radius", () => {
    it("calculates accurate bounding box around centroid without falling back to defaults", () => {
      // Denver, CO (approx 39.7392, -104.9903)
      const bbox = calculateBoundingBox(39.7392, -104.9903, 25);
      expect(bbox.xmin).toBeLessThan(-104.9903);
      expect(bbox.xmax).toBeGreaterThan(-104.9903);
      expect(bbox.ymin).toBeLessThan(39.7392);
      expect(bbox.ymax).toBeGreaterThan(39.7392);
      expect(bbox.radiusKm).toBe(25);
    });

    it("clamps radius between 1km and 100km", () => {
      const minBbox = calculateBoundingBox(40.0, -75.0, 0);
      expect(minBbox.radiusKm).toBe(1);

      const maxBbox = calculateBoundingBox(40.0, -75.0, 500);
      expect(maxBbox.radiusKm).toBe(100);
    });
  });

  describe("SQL Query Builder & Parameter Binding (No SQL Injection)", () => {
    it("builds parameterized SQL with bbox, filters, and binds all user inputs", () => {
      const query = buildOvertureSql({
        release: "2026-11-18.0",
        bbox: { xmin: -122.5, xmax: -122.0, ymin: 37.5, ymax: 38.0 },
        country: "United States",
        operatingStatus: "open",
        minConfidence: 0.6,
        excludeBrands: true,
        requireWebsiteOrPhone: true,
        taxonomies: ["gift_shop", "home_decor_store"],
        basicCategories: ["gift_shop"],
        nameRegex: "(?i)(gift|curio)",
        limit: 150,
      });

      // Verify no user inputs are interpolated as raw unparameterized text in the SQL
      expect(query.sql).toContain("bbox.xmin BETWEEN ? AND ?");
      expect(query.sql).toContain("bbox.ymin BETWEEN ? AND ?");
      expect(query.sql).toContain("confidence >= ?");
      expect(query.sql).toContain("brand IS NULL");
      expect(query.sql).toContain("(websites[1] IS NOT NULL OR phones[1] IS NOT NULL)");
      expect(query.sql).toContain("taxonomy.primary IN (?, ?)");
      expect(query.sql).toContain("basic_category IN (?)");
      expect(query.sql).toContain("regexp_matches(names.primary, ?)");
      expect(query.sql).toContain("LIMIT ?");
      // Push LIMIT into inner scan before ordering so S3 Parquet reads terminate early
      expect(query.sql).toContain("SELECT * FROM (");
      expect(query.sql).toContain(") AS overture_candidates\nORDER BY (website IS NOT NULL) DESC, confidence DESC");
      expect(query.sql).not.toContain("hive_partitioning=1");

      // Verify binds array has every single bound parameter in order
      expect(query.binds[0]).toBe("2026-11-18.0");
      expect(query.binds).toContain(-122.5);
      expect(query.binds).toContain(-122.0);
      expect(query.binds).toContain(37.5);
      expect(query.binds).toContain(38.0);
      expect(query.binds).toContain(0.6);
      expect(query.binds).toContain("gift_shop");
      expect(query.binds).toContain("home_decor_store");
      expect(query.binds).toContain("(?i)(gift|curio)");
      expect(query.binds[query.binds.length - 1]).toBe(150);
    });

    it("allows keeping chain brands and places without website/phone when toggled", () => {
      const query = buildOvertureSql({
        bbox: { xmin: -120, xmax: -119, ymin: 34, ymax: 35 },
        excludeBrands: false,
        requireWebsiteOrPhone: false,
      });

      expect(query.sql).not.toContain("brand IS NULL");
      expect(query.sql).not.toContain("(websites[1] IS NOT NULL OR phones[1] IS NOT NULL)");
    });
  });

  describe("Row to RawLead mapping", () => {
    it("maps a full Overture row accurately without Austin/Texas defaults", () => {
      const sampleRow: OvertureRawRow = {
        id: "overture-test-123",
        company: "Pacific Coast Sound & Imports",
        website: "https://pacificsound.com/?utm_source=google&ref=123",
        phone: "+1 (415) 555-9081",
        email: "wholesale@pacificsound.com",
        address: "101 Ocean Ave",
        city: "San Francisco",
        state: "US-CA",
        postcode: "94102",
        country: "US",
        xmin: -122.4194,
        ymin: 37.7749,
        confidence: 0.94,
        basic_category: "gift_shop",
        taxonomy_primary: "gift_shop",
        brand_name: null,
        operating_status: "open",
      };

      const lead = mapOvertureRowToLead(sampleRow);

      expect(lead.company).toBe("Pacific Coast Sound & Imports");
      expect(lead.website).toBe("https://pacificsound.com"); // tracking params stripped
      expect(lead.phone).toBe("+1 (415) 555-9081");
      expect(lead.email).toBe("wholesale@pacificsound.com");
      expect(lead.address).toBe("101 Ocean Ave");
      expect(lead.city).toBe("San Francisco");
      expect(lead.state).toBe("CA"); // US- prefix removed
      expect(lead.country).toBe("United States");
      expect(lead.source).toBe("OVERTURE");
      expect(lead.sourceRef).toBe("overture-test-123");
      expect(lead.needsWebsiteResearch).toBe(false);

      const notes = JSON.parse(lead.notes || "{}");
      expect(notes.overtureConfidence).toBe(0.94);
      expect(notes.basicCategory).toBe("gift_shop");
      expect(notes.taxonomyPrimary).toBe("gift_shop");
    });

    it("handles row with missing website/phone gracefully and sets needsWebsiteResearch", () => {
      const sparseRow: OvertureRawRow = {
        id: "overture-sparse-456",
        company: "Evergreen Crafts",
        website: null,
        phone: null,
        email: null,
        address: "742 Evergreen Terrace",
        city: "Springfield",
        state: "OR",
        postcode: "97477",
        country: "US",
        xmin: -123.0,
        ymin: 44.0,
        confidence: 0.72,
        basic_category: "home_decor_store",
        taxonomy_primary: "home_decor_store",
        brand_name: null,
        operating_status: "open",
      };

      const lead = mapOvertureRowToLead(sparseRow);

      expect(lead.company).toBe("Evergreen Crafts");
      expect(lead.website).toBeUndefined();
      expect(lead.needsWebsiteResearch).toBe(true);
      expect(lead.city).toBe("Springfield");
      expect(lead.state).toBe("OR");
      expect(lead.city).not.toBe("Austin");
      expect(lead.state).not.toBe("Texas");
    });

    it("cleans and normalizes website URLs correctly", () => {
      expect(normalizeWebsiteUrl("example.com")).toBe("https://example.com");
      expect(normalizeWebsiteUrl("https://example.com/store/?utm_medium=cpc&id=5")).toBe("https://example.com/store?id=5");
      expect(normalizeWebsiteUrl("")).toBeUndefined();
      expect(normalizeWebsiteUrl(null)).toBeUndefined();
    });
  });

  describe("OvertureProvider execution & query cache", () => {
    it("uses query executor, yields mapped leads, and serves cache hit on repeat query", async () => {
      const mockRows: OvertureRawRow[] = [
        {
          id: "row-1",
          company: "Cascadia Sound Bowls",
          website: "https://cascadiasound.com",
          phone: "+1 503 555 0100",
          email: "buyer@cascadiasound.com",
          address: "500 NW 23rd Ave",
          city: "Portland",
          state: "OR",
          postcode: "97210",
          country: "US",
          xmin: -122.69,
          ymin: 45.52,
          confidence: 0.95,
          basic_category: "gift_shop",
          taxonomy_primary: "gift_shop",
          brand_name: null,
          operating_status: "open",
        },
      ];

      const executorMock = vi.fn().mockResolvedValue(mockRows);
      setMockQueryExecutor(executorMock);

      const provider = new OvertureProvider();

      const uniqueProduct = `Singing Bowls ${Date.now()}`;

      // First call (cache miss)
      const results1 = [];
      for await (const lead of provider.search({
        product: uniqueProduct,
        city: "Portland",
        state: "Oregon",
        country: "United States",
        buyerTypes: ["Gift Shops"],
        providers: ["overture"],
        resultCap: 10,
      })) {
        results1.push(lead);
      }

      expect(results1).toHaveLength(1);
      expect(results1[0].company).toBe("Cascadia Sound Bowls");
      expect(results1[0].source).toBe("OVERTURE");
      expect(executorMock).toHaveBeenCalledTimes(1);

      // Second call with same parameters (cache hit -> executor should not be called again)
      const results2 = [];
      for await (const lead of provider.search({
        product: uniqueProduct,
        city: "Portland",
        state: "Oregon",
        country: "United States",
        buyerTypes: ["Gift Shops"],
        providers: ["overture"],
        resultCap: 10,
      })) {
        results2.push(lead);
      }

      expect(results2).toHaveLength(1);
      expect(results2[0].company).toBe("Cascadia Sound Bowls");
      // Executor still called only once
      expect(executorMock).toHaveBeenCalledTimes(1);
    });

    it("throws helpful actionable error when DuckDB query times out", async () => {
      setMockQueryExecutor(async () => {
        throw new Error("Overture DuckDB query timed out after 120s.");
      });

      const provider = new OvertureProvider();
      await expect(async () => {
        for await (const _ of provider.search({
          product: "Singing Bowls",
          city: "Seattle",
          state: "Washington",
          country: "United States",
          buyerTypes: ["Wholesalers"],
          providers: ["overture"],
          resultCap: 10,
        })) {
          // iterate
        }
      }).rejects.toThrow(/Overture search timed out/);
    });

    it("throws accurate Application Control error without misleading write-permission message", async () => {
      setMockQueryExecutor(async () => {
        throw new Error(
          'Overture DuckDB query failed: IO Error: Extension "C:\\repo\\data\\duckdb_extensions\\v2.0.0\\windows_amd64\\httpfs.duckdb_extension" could not be loaded: An Application Control policy has blocked this file.'
        );
      });

      const provider = new OvertureProvider();
      await expect(async () => {
        for await (const _ of provider.search({
          product: "Singing Bowls",
          city: "Seattle",
          state: "Washington",
          country: "United States",
          buyerTypes: ["Wholesalers"],
          providers: ["overture"],
          resultCap: 10,
        })) {
          // iterate
        }
      }).rejects.toThrow(/Windows Application Control policy/);
    });
  });
});
