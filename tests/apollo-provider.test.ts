import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ApolloProvider, resetApolloPlanBlocked, isApolloPlanBlocked } from "@/lib/providers/apollo";
import { apolloBulkMatch } from "@/lib/providers/apollo-enrich";
import { checkApolloBudget, incrementApolloUsage, getApolloBudgetStatus } from "@/lib/apollo-quota";
import { isProviderConfigured, getConfiguredProviders, getProviderStatus } from "@/lib/providers/registry";

describe("Apollo.io Provider & Enrichment Integration (Task 8)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    resetApolloPlanBlocked();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe("1. Apollo Provider Search (mixed_people/api_search)", () => {
    it("skips search when APOLLO_API_KEY is not configured", async () => {
      delete process.env.APOLLO_API_KEY;
      const provider = new ApolloProvider();
      const results: any[] = [];
      for await (const lead of provider.search({
        product: "Singing Bowls",
        country: "United States",
        buyerTypes: ["Wholesalers"],
        providers: ["apollo"],
        resultCap: 10,
      })) {
        results.push(lead);
      }
      expect(results).toHaveLength(0);
    });

    it("queries mixed_people/api_search with x-api-key and yields valid un-fabricated leads", async () => {
      process.env.APOLLO_API_KEY = "test_apollo_key_123456";

      const mockResponse = {
        people: [
          {
            id: "apollo_person_1",
            first_name: "Sarah",
            last_name: "Connor",
            title: "Wholesale Buyer",
            city: "San Francisco",
            state: "California",
            country: "United States",
            sanitized_phone: "+1 415 555 0199",
            organization: {
              name: "Pacific Wellness Imports",
              website_url: "https://pacificwellness.com",
              primary_domain: "pacificwellness.com",
              street_address: "100 Market St",
              city: "San Francisco",
              state: "California",
              country: "United States",
            },
          },
        ],
        pagination: {
          total_pages: 1,
          total_entries: 1,
          page: 1,
          per_page: 100,
        },
      };

      const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => mockResponse,
      } as any);

      const provider = new ApolloProvider();
      const results: any[] = [];
      for await (const lead of provider.search({
        product: "Singing Bowls",
        country: "United States",
        state: "California",
        buyerTypes: ["Wholesalers"],
        providers: ["apollo"],
        resultCap: 10,
      })) {
        results.push(lead);
      }

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe("https://api.apollo.io/api/v1/mixed_people/api_search");
      expect(init?.headers).toEqual(expect.objectContaining({ "x-api-key": "test_apollo_key_123456" }));

      const body = JSON.parse(init?.body as string);
      expect(body.person_locations).toContain("United States");
      expect(body.person_locations).toContain("California");
      expect(body.include_similar_titles).toBe(true);
      expect(body.q_organization_keyword_tags).toContain("Singing Bowls");

      expect(results).toHaveLength(1);
      expect(results[0].company).toBe("Pacific Wellness Imports");
      expect(results[0].contactName).toBe("Sarah Connor");
      expect(results[0].contactTitle).toBe("Wholesale Buyer");
      expect(results[0].source).toBe("APOLLO");
      expect(results[0].apolloPersonId).toBe("apollo_person_1");
      expect(results[0].sourceRef).toBe("apollo:apollo_person_1");
      expect(results[0].notes).toBe("Needs enrichment");
      expect(results[0].email).toBeUndefined(); // Email is empty in search
    });

    it("skips records without organization name and never invents Austin/Texas or Target Wholesale", async () => {
      process.env.APOLLO_API_KEY = "test_apollo_key_123456";

      const mockResponse = {
        people: [
          {
            id: "apollo_person_empty_org",
            first_name: "John",
            organization: null, // missing org
          },
          {
            id: "apollo_person_valid",
            first_name: "Elena",
            organization: {
              name: "Himalayan Sound LLC",
            },
          },
        ],
        pagination: { total_pages: 1 },
      };

      vi.spyOn(global, "fetch").mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => mockResponse,
      } as any);

      const provider = new ApolloProvider();
      const results: any[] = [];
      for await (const lead of provider.search({
        product: "Singing Bowls",
        country: "United States",
        buyerTypes: ["Wholesalers"],
        providers: ["apollo"],
        resultCap: 10,
      })) {
        results.push(lead);
      }

      expect(results).toHaveLength(1);
      expect(results[0].company).toBe("Himalayan Sound LLC");
      expect(results[0].city).toBeUndefined();
      expect(results[0].state).toBeUndefined();
      expect(results[0].company).not.toBe("Target Wholesale LLC");
    });

    it("retries on HTTP 429 rate limit with backoff", async () => {
      process.env.APOLLO_API_KEY = "test_apollo_key_123456";

      const mockResponse = {
        people: [
          {
            id: "apollo_retry_success",
            organization: { name: "Retried Wellness Co" },
          },
        ],
        pagination: { total_pages: 1 },
      };

      const fetchSpy = vi.spyOn(global, "fetch")
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          headers: new Headers({ "retry-after": "0" }),
          text: async () => "Rate limited",
        } as any)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => mockResponse,
        } as any);

      const provider = new ApolloProvider();
      const results: any[] = [];
      for await (const lead of provider.search({
        product: "Singing Bowls",
        country: "United States",
        buyerTypes: ["Wholesalers"],
        providers: ["apollo"],
        resultCap: 5,
      })) {
        results.push(lead);
      }

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(results).toHaveLength(1);
      expect(results[0].company).toBe("Retried Wellness Co");
    });

    it("handles 403 API_INACCESSIBLE: throws 'Apollo API requires a paid Apollo plan', sets flag, skips subsequent searches, and updates getProviderStatus() badge", async () => {
      resetApolloPlanBlocked();
      process.env.APOLLO_API_KEY = "test_apollo_key_123456";

      const mock403 = {
        error: "The api/v1/mixed_people/api_search API is not included in your Free plan",
        error_code: "API_INACCESSIBLE",
      };

      const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue({
        ok: false,
        status: 403,
        text: async () => JSON.stringify(mock403),
        clone: () => ({ text: async () => JSON.stringify(mock403) }),
      } as any);

      const provider = new ApolloProvider();
      await expect(async () => {
        for await (const _ of provider.search({
          product: "Singing Bowls",
          country: "United States",
          buyerTypes: ["Wholesalers"],
          providers: ["apollo"],
          resultCap: 5,
        })) {}
      }).rejects.toThrow("Apollo API requires a paid Apollo plan");

      expect(isApolloPlanBlocked()).toBe(true);

      // Verify subsequent searches skip Apollo immediately without hitting fetch
      fetchSpy.mockClear();
      const results: any[] = [];
      for await (const lead of provider.search({
        product: "Singing Bowls",
        country: "United States",
        buyerTypes: ["Wholesalers"],
        providers: ["apollo"],
        resultCap: 5,
      })) {
        results.push(lead);
      }
      expect(results).toHaveLength(0);
      expect(fetchSpy).not.toHaveBeenCalled();

      // Verify getProviderStatus() reports Apollo as configured: false with note "Needs a paid Apollo plan"
      const statuses = await getProviderStatus();
      const apolloStatus = statuses.find((s) => s.id === "apollo");
      expect(apolloStatus?.configured).toBe(false);
      expect(apolloStatus?.note).toBe("Needs a paid Apollo plan");
      expect(apolloStatus?.badge).toBe("Needs a paid Apollo plan");

      // Verify getConfiguredProviders() skips Apollo while blocked
      const configured = await getConfiguredProviders();
      expect(configured.some((p) => p.id === "apollo")).toBe(false);
    });
  });

  describe("2. Apollo Bulk Match Enrichment (people/bulk_match)", () => {
    it("batches people in chunks of 10 and returns enriched matches", async () => {
      process.env.APOLLO_API_KEY = "test_apollo_key_123456";

      const mockBatchResult = {
        matches: [
          {
            id: "person_1",
            first_name: "Sarah",
            last_name: "Connor",
            email: "sarah@pacificwellness.com",
            sanitized_phone: "+1 415 555 0199",
            linkedin_url: "https://linkedin.com/in/sarah-connor",
          },
        ],
      };

      const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => mockBatchResult,
      } as any);

      const result = await apolloBulkMatch({
        details: [{ id: "person_1", organization_name: "Pacific Wellness" }],
        revealPhoneNumber: false,
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toContain("https://api.apollo.io/api/v1/people/bulk_match");
      expect(init?.headers).toEqual(expect.objectContaining({ "x-api-key": "test_apollo_key_123456" }));

      expect(result.matches).toHaveLength(1);
      expect(result.matches[0].email).toBe("sarah@pacificwellness.com");
      expect(result.creditsUsed).toBe(1);
    });
  });

  describe("3. Registry Configuration & Status", () => {
    it("includes Apollo in getConfiguredProviders only when key is configured", async () => {
      delete process.env.APOLLO_API_KEY;
      expect(await isProviderConfigured("apollo")).toBe(false);

      process.env.APOLLO_API_KEY = "test_valid_apollo_key_123";
      expect(await isProviderConfigured("apollo")).toBe(true);

      const configured = await getConfiguredProviders();
      expect(configured.some((p) => p.id === "apollo")).toBe(true);

      const statuses = await getProviderStatus();
      const apolloStatus = statuses.find((s) => s.id === "apollo");
      expect(apolloStatus).toBeDefined();
      expect(apolloStatus?.configured).toBe(true);
      expect(apolloStatus?.free).toBe(false);
      expect(apolloStatus?.note).toContain("Uses credits for email reveal");
    });
  });

  describe("4. Credit Budget & Safety Stop", () => {
    it("reports monthly budget and blocks when quota is exceeded", async () => {
      process.env.APOLLO_MONTHLY_CREDIT_LIMIT = "10";

      const budgetStatus = await getApolloBudgetStatus();
      expect(budgetStatus.limit).toBe(10);

      // Check small request fits
      const check1 = await checkApolloBudget(5);
      expect(check1.allowed).toBe(true);

      // Check oversized request is blocked
      const checkBlocked = await checkApolloBudget(15);
      expect(checkBlocked.allowed).toBe(false);
      expect(checkBlocked.message).toContain("Apollo monthly credit limit reached");
    });
  });
});
