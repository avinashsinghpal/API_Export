import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { POST as createCampaign } from "@/app/api/campaigns/route";
import { POST as sendTestEmail } from "@/app/api/campaigns/test-send/route";
import { POST as testIntegration } from "@/app/api/integrations/test/route";
import { leadsStore } from "@/lib/leads-store";
import { resetSmtpTransporter } from "@/lib/smtp";

vi.mock("@/lib/auth", () => ({
  requireAuth: vi.fn().mockResolvedValue({ workspaceId: "ws_test_dryrun", userId: "user-1" }),
}));

vi.mock("nodemailer", async (importOriginal) => {
  const actual: any = await importOriginal();
  const sendMailMock = vi.fn().mockResolvedValue({ messageId: "<msg-test@gmail.com>", accepted: ["buyer@example.com"], rejected: [] });
  const verifyMock = vi.fn().mockResolvedValue(true);
  const closeMock = vi.fn();

  return {
    ...actual,
    default: {
      ...actual,
      createTransport: vi.fn((opts?: any) => {
        if (opts?.streamTransport) {
          return actual.createTransport(opts);
        }
        return {
          sendMail: sendMailMock,
          verify: verifyMock,
          close: closeMock,
        };
      }),
    },
  };
});

describe("Task 3: No Fake Success & Truthful Reporting", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    resetSmtpTransporter();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetSmtpTransporter();
  });

  describe("Unconfigured SMTP Protection", () => {
    it("returns HTTP 400 with exact actionable message when SMTP is unconfigured", async () => {
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASS;
      delete process.env.EMAIL_DRY_RUN;
      delete process.env.GMAIL_SIMULATE;

      const testReq = new NextRequest("http://localhost:3000/api/campaigns/test-send", {
        method: "POST",
        body: JSON.stringify({
          recipientEmail: "buyer@example.com",
          subject: "Test",
          bodyTemplate: "Body",
        }),
      });

      const testRes = await sendTestEmail(testReq);
      expect(testRes.status).toBe(400);

      const testData = await testRes.json();
      expect(testData.error).toBe(
        "Email is not configured. Add SMTP_USER and SMTP_PASS (Gmail app password) to .env.local."
      );

      const campReq = new NextRequest("http://localhost:3000/api/campaigns", {
        method: "POST",
        body: JSON.stringify({
          name: "Test Campaign",
          product: "Singing Bowls",
          subject: "Inquiry",
          bodyTemplate: "Hello {{contact_name}} at {{company_name}}",
        }),
      });

      const campRes = await createCampaign(campReq);
      expect(campRes.status).toBe(400);

      const campData = await campRes.json();
      expect(campData.error).toBe(
        "Email is not configured. Add SMTP_USER and SMTP_PASS (Gmail app password) to .env.local."
      );
    });
  });

  describe("Dry-Run Simulation Mode", () => {
    it("test-send returns simulated:true and does not send real email when EMAIL_DRY_RUN=true", async () => {
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASS;
      process.env.EMAIL_DRY_RUN = "true";

      const testReq = new NextRequest("http://localhost:3000/api/campaigns/test-send", {
        method: "POST",
        body: JSON.stringify({
          recipientEmail: "buyer@example.com",
          subject: "Test Subject",
          bodyTemplate: "Test Body",
        }),
      });

      const res = await sendTestEmail(testReq);
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.simulated).toBe(true);
      expect(data.message).toContain("SIMULATED - no email was sent");
      expect(data.message).not.toContain("via Gmail");
    });

    it("campaign dispatch does NOT change lead.emailStatus in dry run mode and leaves delivered=0", async () => {
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASS;
      process.env.EMAIL_DRY_RUN = "true";

      // Create a lead with not_sent status
      const created = leadsStore.createLead("ws_test_dryrun", {
        company: "DryRun Boutique LLC",
        email: "dryrun@boutique.com",
        country: "United States",
        emailValid: true,
        aiClass: "b2b",
        emailStatus: "not_sent",
      });

      const leadId = created.lead!.id;

      const campReq = new NextRequest("http://localhost:3000/api/campaigns", {
        method: "POST",
        body: JSON.stringify({
          name: "Dry Run Test Campaign",
          product: "Singing Bowls",
          subject: "Catalog for {{company_name}}",
          bodyTemplate: "Hello {{contact_name}}, please review our {{product}} catalog.",
          leadIds: [leadId],
        }),
      });

      const res = await createCampaign(campReq);
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.simulated).toBe(true);
      expect(data.message).toContain("SIMULATED");
      expect(data.message).not.toContain("via Gmail");
      expect(data.campaign.delivered).toBe(0);

      // Verify lead.emailStatus was NOT mutated to 'sent'
      const checkLead = leadsStore.getLead(leadId, "ws_test_dryrun");
      expect(checkLead?.emailStatus).toBe("not_sent");
    });
  });

  describe("Real Integration Checks (Zero Fake Success)", () => {
    it("POST /api/integrations/test returns failure for unverified providers with no random latency", async () => {
      const req = new NextRequest("http://localhost:3000/api/integrations/test", {
        method: "POST",
        body: JSON.stringify({ provider: "apollo" }),
      });

      const res = await testIntegration(req);
      expect(res.status).toBe(400);

      const data = await res.json();
      expect(data.success).toBe(false);
      expect(data.message).toContain("Live check not implemented for apollo");
    });

    it("POST /api/integrations/test runs real verifySmtp for smtp provider", async () => {
      process.env.SMTP_USER = "exporter@gmail.com";
      process.env.SMTP_PASS = "valid16character";
      process.env.EMAIL_DRY_RUN = "true";

      const req = new NextRequest("http://localhost:3000/api/integrations/test", {
        method: "POST",
        body: JSON.stringify({ provider: "smtp" }),
      });

      const res = await testIntegration(req);
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.provider).toBe("smtp");
      expect(typeof data.latencyMs).toBe("number");
      expect(data.message).toContain("operational");
    });
  });
});
