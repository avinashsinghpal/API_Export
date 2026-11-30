import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { GeminiClassificationSchema } from "@/lib/validations";
import { classifyLeadWithGemini, resetGeminiModelCache } from "@/lib/gemini";
import { logger } from "@/lib/logger";

describe("Gemini AI B2B Classification Engine", () => {
  beforeEach(() => {
    resetGeminiModelCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    resetGeminiModelCache();
    vi.restoreAllMocks();
  });

  it("validates structured JSON output conforming to GeminiClassificationSchema", () => {
    const validOutput = {
      classification: "b2b",
      buyerType: "wholesaler",
      confidence: 0.96,
      reasoning: "Established US wholesale LLC distributing meditation acoustics to showrooms.",
    };

    const parsed = GeminiClassificationSchema.parse(validOutput);
    expect(parsed.classification).toBe("b2b");
    expect(parsed.buyerType).toBe("wholesaler");
    expect(parsed.confidence).toBe(0.96);
  });

  it("rejects invalid confidence scores exceeding 1.0", () => {
    const invalidOutput = {
      classification: "b2b",
      buyerType: "importer",
      confidence: 1.5,
      reasoning: "Invalid score test",
    };

    expect(() => GeminiClassificationSchema.parse(invalidOutput)).toThrow();
  });

  it("classifies commercial showroom entities as B2B", async () => {
    const result = await classifyLeadWithGemini({
      company: "Austin Artisan Sound & Decor Showroom",
      website: "https://austinartisansound.com",
    });

    expect(result.classification).toBe("b2b");
    expect(result.buyerType).toBe("showroom");
    expect(result.confidence).toBeGreaterThanOrEqual(0.85);
  });

  it("filters out personal consumer hobbyists to protect sender domain", async () => {
    const result = await classifyLeadWithGemini({
      company: "My Personal Meditation Blog & Fan Club",
      homepageText: "This is a personal collection of bells and hobby decor, not for sale.",
    });

    expect(result.classification).toBe("consumer");
    expect(result.buyerType).toBe("individual");
  });

  it("handles first model 404 then second succeeds and caches working model", async () => {
    const originalFetch = global.fetch;
    const requestedUrls: string[] = [];

    const mockResponseSuccess = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  classification: "b2b",
                  buyerType: "distributor",
                  confidence: 0.98,
                  reasoning: "Verified bulk distributor via Gemini API",
                }),
              },
            ],
          },
        },
      ],
    };

    const fetchMock = vi.fn().mockImplementation(async (url: string | URL | Request) => {
      const urlStr = url.toString();
      requestedUrls.push(urlStr);

      if (urlStr.includes("gemini-3.5-flash")) {
        return new Response(
          JSON.stringify({
            error: {
              code: 404,
              message: "models/gemini-3.5-flash is not found for API version v1beta",
              status: "NOT_FOUND",
            },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } }
        );
      }

      if (urlStr.includes("gemini-3.1-flash-lite")) {
        return new Response(JSON.stringify(mockResponseSuccess), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response("Not Found", { status: 404 });
    });

    global.fetch = fetchMock as any;

    try {
      const result1 = await classifyLeadWithGemini({
        company: "Global Sound Acoustics Inc",
        website: "https://globalsound.com",
        apiKey: "AIzaSyTestValidFakeKey1234567890",
      });

      expect(result1.classification).toBe("b2b");
      expect(result1.buyerType).toBe("distributor");
      expect(result1.confidence).toBe(0.98);

      // Verify that first call attempted gemini-3.5-flash, got 404, then fallback gemini-3.1-flash-lite succeeded
      expect(requestedUrls.some((u) => u.includes("gemini-3.5-flash"))).toBe(true);
      expect(requestedUrls.some((u) => u.includes("gemini-3.1-flash-lite"))).toBe(true);

      const requestCountAfterFirst = requestedUrls.length;

      // Second call: must use cached working model directly without re-trying 404 model
      const result2 = await classifyLeadWithGemini({
        company: "Aura Sound Showroom LLC",
        website: "https://aurasound.com",
        apiKey: "AIzaSyTestValidFakeKey1234567890",
      });

      expect(result2.classification).toBe("b2b");
      // Exactly 1 new request made for the second call
      expect(requestedUrls.length).toBe(requestCountAfterFirst + 1);
      // The new request was directly to the cached model gemini-3.1-flash-lite
      expect(requestedUrls[requestedUrls.length - 1]).toContain("gemini-3.1-flash-lite");
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("handles all models 404 with one error log and falls back to non-AI behavior without retrying per lead", async () => {
    const originalFetch = global.fetch;
    const requestedUrls: string[] = [];
    const loggerErrorSpy = vi.spyOn(logger, "error");

    const fetchMock = vi.fn().mockImplementation(async (url: string | URL | Request) => {
      const urlStr = url.toString();
      requestedUrls.push(urlStr);
      return new Response(
        JSON.stringify({
          error: {
            code: 404,
            message: "Model not found",
            status: "NOT_FOUND",
          },
        }),
        { status: 404, headers: { "Content-Type": "application/json" } }
      );
    });

    global.fetch = fetchMock as any;

    try {
      // First lead: should try all candidate models (primary + fallbacks), see all 404, log single clear error
      const result1 = await classifyLeadWithGemini({
        company: "Lotus Tibetan Bowls Wholesaler",
        website: "https://lotustibetan.com",
        apiKey: "AIzaSyTestValidFakeKey1234567890",
      });

      // Falls back to heuristic B2B classification
      expect(result1.classification).toBe("b2b");
      expect(result1.buyerType).toBe("wholesaler");

      // Verify the single clear error was logged
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        "No Gemini model available - check GEMINI_MODEL and your API key"
      );

      const requestsAfterFirstLead = requestedUrls.length;
      expect(requestsAfterFirstLead).toBeGreaterThanOrEqual(3); // primary + 2 fallbacks

      // Second lead: should NOT retry any model calls because allModelsUnavailable is tripped
      const result2 = await classifyLeadWithGemini({
        company: "Singing Bowl Importers USA",
        website: "https://singingbowlimporters.com",
        apiKey: "AIzaSyTestValidFakeKey1234567890",
      });

      expect(result2.classification).toBe("b2b");
      expect(result2.buyerType).toBe("importer");
      // No additional fetch calls made
      expect(requestedUrls.length).toBe(requestsAfterFirstLead);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("handles 403 API key error and logs key error with status, never logging the key", async () => {
    const originalFetch = global.fetch;
    const loggerErrorSpy = vi.spyOn(logger, "error");
    const fakeKey = "AIzaSySecretFakeApiKey12345678";

    const fetchMock = vi.fn().mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: "The caller does not have permission / API key invalid",
            status: "PERMISSION_DENIED",
          },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      );
    });

    global.fetch = fetchMock as any;

    try {
      const result = await classifyLeadWithGemini({
        company: "Harmonic Imports LLC",
        website: "https://harmonicimports.com",
        apiKey: fakeKey,
      });

      // Graceful fallback to heuristic classification
      expect(result.classification).toBe("b2b");
      expect(result.buyerType).toBe("importer");

      // Check logger.error call
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 403,
        }),
        expect.stringContaining("Gemini API key error (401/403)")
      );

      // Verify that the secret key was never logged in any logger call
      const allCalls = [
        ...loggerErrorSpy.mock.calls,
      ];
      for (const callArgs of allCalls) {
        const serialized = JSON.stringify(callArgs);
        expect(serialized).not.toContain(fakeKey);
      }
    } finally {
      global.fetch = originalFetch;
    }
  });
});
