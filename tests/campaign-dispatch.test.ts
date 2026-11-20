import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET as getCampaigns, POST as createCampaign } from "@/app/api/campaigns/route";
import { GET as getCampaignById, PATCH as updateCampaignStatus } from "@/app/api/campaigns/[id]/route";
import { leadsStore } from "@/lib/leads-store";

vi.mock("@/lib/auth", () => ({
  requireAuth: vi.fn().mockResolvedValue({ workspaceId: "ws_test_campaign", userId: "user-1" }),
}));

vi.mock("@/lib/gmail", async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    sendGmailMessage: vi.fn().mockResolvedValue({ messageId: "msg-test-1", threadId: "th-test-1" }),
  };
});

describe("Task 3: Campaign Dispatch, Daily Budget & State Tracking", () => {
  beforeEach(() => {
    process.env.GMAIL_SIMULATE = "true";
  });

  it("GET /api/campaigns returns campaigns array and daily stats", async () => {
    const req = new NextRequest("http://localhost:3000/api/campaigns");
    const res = await getCampaigns(req);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(Array.isArray(data.campaigns)).toBe(true);
    expect(typeof data.sentToday).toBe("number");
    expect(typeof data.dailyCap).toBe("number");
  });

  it("POST /api/campaigns validates input and dispatches to eligible leads", async () => {
    // Add a qualified lead
    leadsStore.createLead("ws_test_campaign", {
      company: "Aura Sound Living LLC",
      email: "buyer@aurasoundliving.com",
      country: "United States",
      emailValid: true,
      aiClass: "b2b",
      emailStatus: "not_sent",
    });

    const body = {
      name: "Q4 Wholesale Tibetan Bowls",
      product: "Singing Bowls",
      country: "United States",
      subject: "Wholesale Singing Bowls for {{company_name}}",
      bodyTemplate: "Dear {{contact_name}}, we manufacture authentic handcrafted singing bowls in India.",
      sendConfig: {
        dailyCap: 20,
        delayMin: 1,
        delayMax: 2,
        autoStopBounce: true,
      },
    };

    const req = new NextRequest("http://localhost:3000/api/campaigns", {
      method: "POST",
      body: JSON.stringify(body),
    });

    const res = await createCampaign(req);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.campaign).toBeDefined();
    expect(data.plannedCount).toBeGreaterThanOrEqual(1);

    const createdId = data.campaign.id;
    // Check GET campaign by id
    const getReq = new NextRequest(`http://localhost:3000/api/campaigns/${createdId}`);
    const getRes = await getCampaignById(getReq, { params: Promise.resolve({ id: createdId }) });
    expect(getRes.status).toBe(200);

    // Check PATCH status
    const patchReq = new NextRequest(`http://localhost:3000/api/campaigns/${createdId}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "paused" }),
    });
    const patchRes = await updateCampaignStatus(patchReq, { params: Promise.resolve({ id: createdId }) });
    expect(patchRes.status).toBe(200);
  });
});
