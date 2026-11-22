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
});
