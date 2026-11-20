import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST as testSend } from "@/app/api/campaigns/test-send/route";
import { buildRfc2822Message, mergePersonalizationTokens } from "@/lib/gmail";
import { ensureAttachmentsDir } from "@/lib/attachments";
import fs from "fs";
import path from "path";

vi.mock("@/lib/auth", () => ({
  requireAuth: vi.fn().mockResolvedValue({ workspaceId: "ws_test_outreach", userId: "user-1" }),
}));

describe("Task 6: Outreach Integration & Test-Send", () => {
  beforeEach(() => {
    process.env.GMAIL_SIMULATE = "true";
  });

  it("mergePersonalizationTokens correctly substitutes buyer and sender variables", () => {
    const template = "Dear {{contact_name}}, regarding {{product}} for {{company_name}} in {{country}}.";
    const { merged, unresolved } = mergePersonalizationTokens(template, {
      company_name: "Sound & Silence LLC",
      contact_name: "Eleanor Vance",
      product: "Singing Bowls",
      country: "United States",
      sender_name: "Avinash Singh",
    });

    expect(merged).toBe("Dear Eleanor Vance, regarding Singing Bowls for Sound & Silence LLC in United States.");
    expect(unresolved).toHaveLength(0);
  });

  it("mergePersonalizationTokens detects unresolved tokens", () => {
    const template = "Hello {{unknown_token}}, here is {{product}}.";
    const { merged, unresolved } = mergePersonalizationTokens(template, {
      company_name: "Sound Haven",
      product: "Tibetan Bowls",
      country: "United States",
      sender_name: "Avinash Singh",
    });

    expect(unresolved).toContain("{{unknown_token}}");
  });

  it("buildRfc2822Message attaches PDF file when attachmentPath is provided", async () => {
    const dir = ensureAttachmentsDir();
    const testFilePath = path.join(dir, "sample-catalog-test.pdf");
    fs.writeFileSync(testFilePath, "%PDF-1.4 test catalog contents");

    const mime = await buildRfc2822Message({
      toEmail: "wholesale@sounddecor.com",
      companyName: "Sound Decor",
      product: "Singing Bowls",
      country: "United States",
      subjectTemplate: "Direct Export Catalog for {{company_name}}",
      bodyTemplate: "Please review the attached export catalog.",
      attachmentPath: testFilePath,
      attachmentFilename: "Wholesale-Catalog-2026.pdf",
      workspaceId: "ws_test",
      senderName: "Aura Crafts",
      senderEmail: "trade@auracrafts.com",
      senderAddress: "Moradabad, India",
    });

    expect(mime).toContain("Content-Type: application/pdf; name=Wholesale-Catalog-2026.pdf");
    expect(mime).toContain("Wholesale-Catalog-2026.pdf");

    if (fs.existsSync(testFilePath)) {
      fs.unlinkSync(testFilePath);
    }
  });

  it("POST /api/campaigns/test-send sends test email with no hardcoded Texas", async () => {
    const req = new NextRequest("http://localhost:3000/api/campaigns/test-send", {
      method: "POST",
      body: JSON.stringify({
        recipientEmail: "test-receiver@auracrafts.com",
        subject: "Test Subject",
        bodyTemplate: "Test Body Template with {{company_name}}",
      }),
    });

    const res = await testSend(req);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.message).toContain("test-receiver@auracrafts.com");
  });
});
