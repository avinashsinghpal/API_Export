import { describe, it, expect, beforeEach, vi } from "vitest";
import { validateSenderIdentity, isSampleIdentity } from "../lib/sender-guard";
import { leadsStore } from "../lib/leads-store";
import { NextRequest } from "next/server";
import { GET as getSuppressions, POST as addSuppressions } from "../app/api/suppressions/route";
import { DELETE as deleteSuppression } from "../app/api/suppressions/[id]/route";
import { POST as createCampaign } from "../app/api/campaigns/route";

vi.mock("@/lib/auth", () => ({
  requireAuth: vi.fn().mockResolvedValue({ workspaceId: "ws_guard_test", userId: "user-test" }),
}));

describe("Task 6: Sender Identity Compliance Guard & Suppression Panel", () => {
  beforeEach(() => {
    delete (process.env as any).EMAIL_DRY_RUN;
    delete (process.env as any).GMAIL_SIMULATE;
  });

  describe("validateSenderIdentity", () => {
    it("approves complete, real exporter details", () => {
      const validIdentity = {
        senderName: "Rajesh Sharma",
        senderEmail: "rajesh@sharmahandicrafts.in",
        senderAddress: "12 Industrial Area, Phase II, Jaipur, Rajasthan 302013, India",
      };
      const res = validateSenderIdentity(validIdentity);
      expect(res.valid).toBe(true);
      expect(res.errors).toHaveLength(0);
    });

    it("rejects empty or missing identity fields", () => {
      const res = validateSenderIdentity({
        senderName: "",
        senderEmail: "",
        senderAddress: "",
      });
      expect(res.valid).toBe(false);
      expect(res.errors).toHaveLength(3);
      expect(res.errors[0]).toContain("Sender Name is missing");
      expect(res.errors[1]).toContain("Sender Email is missing");
      expect(res.errors[2]).toContain("Postal Address is missing");
    });

    it("detects and rejects sample/demo identity names", () => {
      expect(isSampleIdentity("Avinash Singh | Aura Crafts Exports")).toBe(true);
      expect(isSampleIdentity("Aura Crafts Exports")).toBe(true);

      const res = validateSenderIdentity({
        senderName: "Avinash Singh | Aura Crafts Exports",
        senderEmail: "real@mybusiness.com",
        senderAddress: "12 Real St, Mumbai, India",
      });
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toContain("matches the demo/sample identity");
    });

    it("detects and rejects sample/demo emails", () => {
      expect(isSampleIdentity("exportleads.demo@gmail.com")).toBe(true);
      expect(isSampleIdentity("avinash@auracraftsexports.com")).toBe(true);

      const res = validateSenderIdentity({
        senderName: "Real Exporter",
        senderEmail: "exportleads.demo@gmail.com",
        senderAddress: "12 Real St, Mumbai, India",
      });
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toContain("matches the demo/sample identity");
    });

    it("detects and rejects sample/demo physical addresses", () => {
      expect(isSampleIdentity("Plot 42, Export Promotion Zone, Moradabad, UP, India - 244001")).toBe(true);
      expect(isSampleIdentity("Moradabad, Uttar Pradesh, India")).toBe(true);

      const res = validateSenderIdentity({
        senderName: "Real Exporter",
        senderEmail: "real@mybusiness.com",
        senderAddress: "Plot 42, Export Promotion Zone, Moradabad, UP, India - 244001",
      });
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toContain("matches the demo/sample address");
    });
  });

  describe("Suppression List API & Matching Rules", () => {
    it("POST /api/suppressions supports bulk multi-line paste and parses emails & domains", async () => {
      const { lead: lead1 } = leadsStore.createLead("ws_guard_test", {
        company: "Blocked Buyer Inc",
        email: "optout@blockedbuyer.com",
        website: "https://blockedbuyer.com",
        emailValid: true,
      });

      const { lead: lead2 } = leadsStore.createLead("ws_guard_test", {
        company: "Competitor Corp",
        email: "sales@competitor.com",
        website: "https://competitor.com",
        emailValid: true,
      });

      const bulkText = `
        optout@blockedbuyer.com
        competitor.com
        # This is a comment that should be ignored
        do-not-email@another.com, bad-domain.org
      `;

      const req = new NextRequest("http://localhost:3000/api/suppressions", {
        method: "POST",
        body: JSON.stringify({ input: bulkText, reason: "manual" }),
      });

      const res = await addSuppressions(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.addedCount).toBe(4);

      // Verify domain suppression suppresses any email under that domain
      expect(leadsStore.isSuppressed("ws_guard_test", "sales@competitor.com")).toBe(true);
      expect(leadsStore.isSuppressed("ws_guard_test", "ceo@competitor.com")).toBe(true);
      expect(leadsStore.isSuppressed("ws_guard_test", "optout@blockedbuyer.com")).toBe(true);

      // Verify leads optedOut was updated
      const updatedLead1 = leadsStore.getLead(lead1!.id, "ws_guard_test");
      expect(updatedLead1?.optedOut).toBe(true);
    });

    it("GET /api/suppressions returns list and DELETE removes entry", async () => {
      const addReq = new NextRequest("http://localhost:3000/api/suppressions", {
        method: "POST",
        body: JSON.stringify({ input: "temp-suppressed@example.com" }),
      });
      const addRes = await addSuppressions(addReq);
      const addData = await addRes.json();
      const createdId = addData.suppressions[0].id;

      // GET
      const getReq = new NextRequest("http://localhost:3000/api/suppressions");
      const getRes = await getSuppressions(getReq);
      expect(getRes.status).toBe(200);
      const getData = await getRes.json();
      expect(getData.suppressions.some((s: any) => s.emailOrDomain === "temp-suppressed@example.com")).toBe(true);

      // DELETE
      const delReq = new NextRequest(`http://localhost:3000/api/suppressions/${createdId}`, { method: "DELETE" });
      const delRes = await deleteSuppression(delReq, { params: Promise.resolve({ id: createdId }) });
      expect(delRes.status).toBe(200);

      expect(leadsStore.isSuppressed("ws_guard_test", "temp-suppressed@example.com")).toBe(false);
    });
  });

  describe("Real Send Rejection on Demo / Incomplete Identity", () => {
    it("POST /api/campaigns blocks real dispatch when sender identity matches sample values", async () => {
      process.env.SMTP_USER = "exporter@gmail.com";
      process.env.SMTP_PASS = "abcdefghijklmnop";
      process.env.EMAIL_DRY_RUN = "false";
      delete (process.env as any).GMAIL_SIMULATE;

      // Ensure settings has demo sender
      leadsStore.updateSettings({
        senderName: "Avinash Singh | Aura Crafts Exports",
        senderEmail: "exportleads.demo@gmail.com",
        senderAddress: "Plot 42, Export Promotion Zone, Moradabad, UP, India - 244001",
      });

      const { lead } = leadsStore.createLead("ws_guard_test", {
        company: "Valid Target",
        email: "target@validtarget.com",
        emailValid: true,
        aiClass: "b2b",
        emailStatus: "not_sent",
      });

      const req = new NextRequest("http://localhost:3000/api/campaigns", {
        method: "POST",
        body: JSON.stringify({
          name: "Test Compliance Rejection",
          product: "Singing Bowls",
          country: "United States",
          subject: "Subject",
          bodyTemplate: "Body template text",
          leadIds: [lead!.id],
        }),
      });

      const res = await createCampaign(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Sender Compliance Guard");
    });
  });
});
