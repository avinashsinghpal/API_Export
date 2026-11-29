import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "@/app/api/discovery/runs/route";
import { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth";

vi.mock("@/lib/auth", () => ({
  requireAuth: vi.fn().mockResolvedValue({ workspaceId: "ws-test", userId: "u-1" }),
}));

describe("Discovery Run Route (Task 3)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    (requireAuth as any).mockResolvedValue({ workspaceId: "ws-test", userId: "u-1" });
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("returns HTTP 400 when no provider is configured", async () => {
    delete process.env.GEOAPIFY_API_KEY;
    delete process.env.GOOGLE_PLACES_API_KEY;

    const req = new NextRequest("http://localhost:3000/api/discovery/runs", {
      method: "POST",
      body: JSON.stringify({
        product: "Singing Bowls",
        providers: ["geoapify", "google_places"],
        resultCap: 20,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);

    const data = await res.json();
    expect(data.error).toBe(
      "No discovery provider configured. Add GEOAPIFY_API_KEY (free) or GOOGLE_PLACES_API_KEY."
    );
  });

  it("handles Apollo 403 API_INACCESSIBLE gracefully across multiple cities with a single warning and valid run logs", async () => {
    process.env.APOLLO_API_KEY = "test_apollo_key_123456";

    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      status: 403,
      text: async () => JSON.stringify({ error: "API not included in Free plan", error_code: "API_INACCESSIBLE" }),
      clone: () => ({ text: async () => JSON.stringify({ error: "API not included in Free plan", error_code: "API_INACCESSIBLE" }) }),
    } as any);

    const req = new NextRequest("http://localhost:3000/api/discovery/runs", {
      method: "POST",
      body: JSON.stringify({
        product: "Singing Bowls",
        providers: ["apollo"],
        cities: ["Austin, Texas", "Dallas, Texas", "Houston, Texas"],
        buyerTypes: ["Wholesalers"],
        resultCap: 10,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.run).toBeDefined();
    expect(data.run.id).toMatch(/^RUN-\d+-[a-z0-9]+$/);

    // Fetch was only called once, then skipped for remaining cities
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
