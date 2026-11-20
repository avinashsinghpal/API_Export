import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { GET, PUT } from "@/app/api/settings/route";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth", () => ({
  requireAuth: vi.fn().mockResolvedValue({ workspaceId: "ws-test", userId: "u-1" }),
}));

describe("Settings API & Key Masking (Task 6)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("masks GEOAPIFY_API_KEY showing only the last 4 characters in GET response", async () => {
    process.env.GEOAPIFY_API_KEY = "geoapify_secret_key_9876";

    const req = new NextRequest("http://localhost:3000/api/settings", { method: "GET" });
    const res = await GET(req);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.settings.geoapifyApiKey).toBe("••••••••9876");
    expect(data.settings.geoapifyApiKey).not.toContain("secret");
  });

  it("includes providerStatus and geoapifyCreditsToday in settings response", async () => {
    process.env.GEOAPIFY_API_KEY = "test_key_1234";

    const req = new NextRequest("http://localhost:3000/api/settings", { method: "GET" });
    const res = await GET(req);
    const data = await res.json();

    expect(data).toHaveProperty("providerStatus");
    expect(Array.isArray(data.providerStatus)).toBe(true);
    expect(data).toHaveProperty("geoapifyCreditsToday");
    expect(data.geoapifyCreditsToday.limit).toBeGreaterThan(0);
  });

  it("masks keys on update response without echoing raw keys", async () => {
    const req = new NextRequest("http://localhost:3000/api/settings", {
      method: "PUT",
      body: JSON.stringify({
        senderName: "Avinash Singh",
        senderEmail: "avinash@example.com",
        senderAddress: "123 Export Zone",
        dailyCap: 50,
        minDelaySeconds: 30,
        maxDelaySeconds: 90,
        warmUpMode: false,
        autoStopOnBounce: true,
        bounceThresholdPct: 5,
        geoapifyApiKey: "super_secret_geoapify_key_abcd",
      }),
    });

    const res = await PUT(req);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.settings.geoapifyApiKey).toBe("••••••••abcd");
    expect(data.settings.geoapifyApiKey).not.toContain("super_secret");
  });
});
