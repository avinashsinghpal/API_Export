import { describe, it, expect, vi, beforeEach } from "vitest";
import { syncLeadsToGoogleSheet } from "@/lib/google-sheets";

describe("Google Sheets Integration Service", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("fails early with clear message if no webhook URL is configured", async () => {
    const result = await syncLeadsToGoogleSheet({
      webhookUrl: "",
      leads: [{ company: "Test Co" }],
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain("No Google Apps Script Webhook URL configured");
  });

  it("handles empty leads array cleanly without dispatching network call", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    const result = await syncLeadsToGoogleSheet({
      webhookUrl: "https://script.google.com/macros/s/test/exec",
      leads: [],
    });

    expect(result.success).toBe(true);
    expect(result.syncedCount).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("formats full lead details and dispatches POST request with redirect follow", async () => {
    const mockFetch = vi.spyOn(global, "fetch").mockResolvedValueOnce({
      ok: true,
      json: async () => ({ status: "success", addedCount: 1 }),
    } as any);

    const result = await syncLeadsToGoogleSheet({
      webhookUrl: "https://script.google.com/macros/s/test-app-script/exec",
      leads: [
        {
          company: "Tibetan Crafts",
          product: "Singing Bowls",
          contactName: "Tenzin",
          email: "tenzin@example.com",
          phone: "+1 555-1234",
          website: "https://tibetan.example.com",
          city: "Portland",
          state: "Oregon",
          country: "United States",
          buyerType: "Wholesaler",
          aiClass: "b2b",
          aiConfidence: 0.95,
          emailValid: true,
          emailStatus: "not_sent",
          source: "OVERTURE",
        },
      ],
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = mockFetch.mock.calls[0];
    expect(calledUrl).toBe("https://script.google.com/macros/s/test-app-script/exec");
    expect(calledInit?.method).toBe("POST");
    expect(calledInit?.redirect).toBe("follow");

    const payload = JSON.parse(calledInit?.body as string);
    expect(payload.leads).toHaveLength(1);
    expect(payload.leads[0].company).toBe("Tibetan Crafts");
    expect(payload.leads[0].product).toBe("Singing Bowls");
    expect(payload.leads[0].aiClass).toBe("b2b");

    expect(result.success).toBe(true);
    expect(result.syncedCount).toBe(1);
  });

  it("handles Google Apps Script error responses gracefully", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce({
      ok: true,
      json: async () => ({ status: "error", message: "Spreadsheet locked by another execution" }),
    } as any);

    const result = await syncLeadsToGoogleSheet({
      webhookUrl: "https://script.google.com/macros/s/test-app-script/exec",
      leads: [{ company: "Aura Test" }],
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain("Spreadsheet locked by another execution");
  });
});
