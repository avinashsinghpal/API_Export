import { describe, it, expect, vi, beforeEach } from "vitest";
import { campaignRunner } from "../lib/campaign-runner";
import { leadsStore } from "../lib/leads-store";
import { clearSendLogsForTesting } from "../lib/smtp-budget";
import * as gmailModule from "../lib/gmail";
import { NextRequest } from "next/server";
import { POST as createCampaign } from "../app/api/campaigns/route";
import { POST as pauseCampaign } from "../app/api/campaigns/[id]/pause/route";
import { POST as resumeCampaign } from "../app/api/campaigns/[id]/resume/route";
import { POST as cancelCampaign } from "../app/api/campaigns/[id]/cancel/route";
import { GET as getProgress } from "../app/api/campaigns/[id]/progress/route";

vi.mock("@/lib/auth", () => ({
  requireAuth: vi.fn().mockResolvedValue({ workspaceId: "ws_runner_test", userId: "user-test" }),
}));

describe("Campaign Runner and Progress Controls (Task 5)", () => {
  beforeEach(() => {
    clearSendLogsForTesting();
    (process.env as any).NODE_ENV = "test";
    process.env.GMAIL_SIMULATE = "true";
  });

  it("queues campaign non-blocking, executes in background, and updates SendLog", async () => {
    const { lead } = leadsStore.createLead("ws_runner_test", {
      company: "Lotus Tibetan Bowls LLC",
      email: "procurement@lotustibetan.com",
      country: "United States",
      emailValid: true,
      aiClass: "b2b",
      emailStatus: "not_sent",
    });

    const campaignId = `camp-run-${Date.now()}`;
    const enq = await campaignRunner.enqueue(campaignId, {
      workspaceId: "ws_runner_test",
      name: "Q1 Wholesale Runner Test",
      product: "Singing Bowls",
      country: "United States",
      subject: "Wholesale Tibetan Bowls for {{company_name}}",
      bodyTemplate: "Dear {{contact_name}}, wholesale catalog.",
      leadIds: [lead!.id],
      sendConfig: {
        dailyCap: 10,
        delayMinSeconds: 0,
        delayMaxSeconds: 0,
      },
    });

    expect(enq.plannedCount).toBe(1);

    // Wait for async runner to finish
    const finished = await campaignRunner.waitForCompletion(campaignId, 3000);
    expect(finished.status).toBe("completed");
    expect(finished.totalPlanned).toBe(1);
    expect(finished.logs.length).toBeGreaterThanOrEqual(1);

    const updatedLead = leadsStore.getLead(lead!.id, "ws_runner_test");
    expect(updatedLead).toBeDefined();
  });

  it("pauses, resumes, and cancels campaign via runner and API routes", async () => {
    const campaignId = `camp-control-${Date.now()}`;
    await campaignRunner.enqueue(campaignId, {
      workspaceId: "ws_runner_test",
      name: "Pause Resume Test",
      product: "Singing Bowls",
      country: "United States",
      subject: "Test Subject",
      bodyTemplate: "Test Body",
      leadIds: ["lead-dummy-1", "lead-dummy-2"],
      sendConfig: {},
    });

    // Test pause route
    const pauseReq = new NextRequest(`http://localhost:3000/api/campaigns/${campaignId}/pause`, { method: "POST" });
    const pauseRes = await pauseCampaign(pauseReq, { params: Promise.resolve({ id: campaignId }) });
    expect(pauseRes.status).toBe(200);
    const pauseData = await pauseRes.json();
    expect(pauseData.status).toBe("paused");

    // Check progress route
    const progReq = new NextRequest(`http://localhost:3000/api/campaigns/${campaignId}/progress`);
    const progRes = await getProgress(progReq, { params: Promise.resolve({ id: campaignId }) });
    expect(progRes.status).toBe(200);
    const progData = await progRes.json();
    expect(progData.progress.status).toBe("paused");

    // Test resume route
    const resumeReq = new NextRequest(`http://localhost:3000/api/campaigns/${campaignId}/resume`, { method: "POST" });
    const resumeRes = await resumeCampaign(resumeReq, { params: Promise.resolve({ id: campaignId }) });
    expect(resumeRes.status).toBe(200);

    // Test cancel route
    const cancelReq = new NextRequest(`http://localhost:3000/api/campaigns/${campaignId}/cancel`, { method: "POST" });
    const cancelRes = await cancelCampaign(cancelReq, { params: Promise.resolve({ id: campaignId }) });
    expect(cancelRes.status).toBe(200);
    const cancelData = await cancelRes.json();
    expect(cancelData.status).toBe("cancelled");
  });

  it("handles HARD_BOUNCE by marking lead bounced and adding to suppression list", async () => {
    const { lead: bounceLead } = leadsStore.createLead("ws_runner_test", {
      company: "Ghost Living LLC",
      email: "ghost@doesnotexist550.com",
      country: "United States",
      emailValid: true,
      aiClass: "b2b",
      emailStatus: "not_sent",
    });

    const sendEmailSpy = vi.spyOn(gmailModule, "sendEmail").mockRejectedValueOnce(
      new Error("550 5.1.1 <ghost@doesnotexist550.com>: Recipient address rejected: User unknown")
    );

    const campaignId = `camp-bounce-${Date.now()}`;
    await campaignRunner.enqueue(campaignId, {
      workspaceId: "ws_runner_test",
      name: "Bounce Handling Test",
      product: "Singing Bowls",
      country: "United States",
      subject: "Subject",
      bodyTemplate: "Body",
      leadIds: [bounceLead!.id],
      sendConfig: { autoStopBounce: false },
    });

    const completed = await campaignRunner.waitForCompletion(campaignId, 3000);
    expect(completed.bouncedCount).toBe(1);

    // Verify lead status
    const lead = leadsStore.getLead(bounceLead!.id, "ws_runner_test");
    expect(lead?.emailStatus).toBe("bounced");

    // Verify suppression
    expect(leadsStore.isSuppressed("ws_runner_test", "ghost@doesnotexist550.com")).toBe(true);

    sendEmailSpy.mockRestore();
  });

  it("pauses immediately on SMTP AUTH failure (535)", async () => {
    const { lead: authLead } = leadsStore.createLead("ws_runner_test", {
      company: "Sound Store LLC",
      email: "buyer@soundstore.com",
      country: "United States",
      emailValid: true,
      aiClass: "b2b",
      emailStatus: "not_sent",
    });

    const sendEmailSpy = vi.spyOn(gmailModule, "sendEmail").mockRejectedValueOnce(
      new Error("535 5.7.8 Username and Password not accepted")
    );

    const campaignId = `camp-auth-fail-${Date.now()}`;
    await campaignRunner.enqueue(campaignId, {
      workspaceId: "ws_runner_test",
      name: "Auth Error Pause Test",
      product: "Singing Bowls",
      country: "United States",
      subject: "Subject",
      bodyTemplate: "Body",
      leadIds: [authLead!.id],
      sendConfig: {},
    });

    const paused = await campaignRunner.waitForCompletion(campaignId, 3000);
    expect(paused.status).toBe("paused");
    expect(paused.lastError).toContain("Gmail rejected the app password");

    sendEmailSpy.mockRestore();
  });

  it("POST /api/campaigns rejects non-B2B leads without override, succeeds with override", async () => {
    const { lead: retailLead } = leadsStore.createLead("ws_runner_test", {
      company: "Consumer Yoga Enthusiast",
      email: "yogi@personal.com",
      country: "United States",
      emailValid: true,
      aiClass: "consumer", // non-B2B
      emailStatus: "not_sent",
    });

    // 1. Without override -> 400
    const failReq = new NextRequest("http://localhost:3000/api/campaigns", {
      method: "POST",
      body: JSON.stringify({
        name: "Test Non-B2B Guard",
        product: "Singing Bowls",
        country: "United States",
        subject: "Subject",
        bodyTemplate: "Body template long enough",
        leadIds: [retailLead!.id],
        override: false,
      }),
    });

    const failRes = await createCampaign(failReq);
    expect(failRes.status).toBe(400);
    const failData = await failRes.json();
    expect(failData.requiresOverride).toBe(true);

    // 2. With override -> 200
    const successReq = new NextRequest("http://localhost:3000/api/campaigns", {
      method: "POST",
      body: JSON.stringify({
        name: "Test Non-B2B Guard",
        product: "Singing Bowls",
        country: "United States",
        subject: "Subject",
        bodyTemplate: "Body template long enough",
        leadIds: [retailLead!.id],
        override: true,
      }),
    });

    const successRes = await createCampaign(successReq);
    expect(successRes.status).toBe(200);
    const successData = await successRes.json();
    expect(successData.success).toBe(true);
    expect(successData.status).toBe("queued");
  });
});
