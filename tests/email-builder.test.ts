import { describe, it, expect, beforeEach } from "vitest";
import {
  escapeHtml,
  textToHtml,
  mergePersonalizationTokens,
  generateUnsubscribeToken,
  verifyUnsubscribeToken,
  buildMailOptions,
  buildRfc2822Message,
} from "@/lib/gmail";

describe("Task 2: Email Builder, HTML Escaping & HMAC Unsubscribe", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  describe("HTML Escaping & Formatting", () => {
    it("escapes dangerous HTML characters in user input", () => {
      const malicious = '<script>alert("XSS")</script> & "quotes" \'apostrophe\'';
      const escaped = escapeHtml(malicious);

      expect(escaped).not.toContain("<script>");
      expect(escaped).toContain("&lt;script&gt;");
      expect(escaped).toContain("&amp;");
      expect(escaped).toContain("&quot;");
      expect(escaped).toContain("&#039;");
    });

    it("textToHtml escapes HTML and converts newlines to <br>", () => {
      const raw = "Line 1\n<b>Line 2</b>\nLine 3";
      const formatted = textToHtml(raw);

      expect(formatted).toContain("Line 1<br>&lt;b&gt;Line 2&lt;/b&gt;<br>Line 3");
    });
  });

  describe("Token Merging & Fallbacks", () => {
    it("falls back to 'Hello,' when contact_name is missing (never 'Purchasing Team')", () => {
      const template = "Dear {{contact_name}},\n\nWe would like to introduce our {{product}} to {{company_name}}.";
      const { merged } = mergePersonalizationTokens(template, {
        company_name: "Sound Goods Inc",
        product: "Singing Bowls",
        sender_name: "Aura Exporter",
      });

      expect(merged).toContain("Hello,\n\nWe would like to introduce");
      expect(merged).not.toContain("Purchasing Team");
      expect(merged).not.toContain("Dear Hello,");
    });

    it("uses provided contact_name when present", () => {
      const template = "Dear {{contact_name}}, regarding {{company_name}}.";
      const { merged } = mergePersonalizationTokens(template, {
        contact_name: "Sarah Jenkins",
        company_name: "Aura Sound",
      });

      expect(merged).toBe("Dear Sarah Jenkins, regarding Aura Sound.");
    });

    it("leaves unfilled required tokens in unresolved list", () => {
      const template = "Catalog for {{company_name}} and {{product}}.";
      const { unresolved } = mergePersonalizationTokens(template, {
        // missing company_name and product
      });

      expect(unresolved).toContain("{{company_name}}");
      expect(unresolved).toContain("{{product}}");
    });

    it("buildMailOptions throws if companyName or product is empty", () => {
      expect(() =>
        buildMailOptions({
          toEmail: "test@example.com",
          companyName: "",
          product: "Singing Bowls",
          subjectTemplate: "Hi",
          bodyTemplate: "Body",
          workspaceId: "ws_1",
          senderName: "Aura",
          senderEmail: "aura@test.com",
          senderAddress: "Moradabad, India",
        })
      ).toThrow("companyName");
    });
  });

  describe("HMAC Unsubscribe Tokens & Headers", () => {
    it("generates a valid HMAC token that verifies successfully", () => {
      process.env.APP_SECRET = "test-secret-key-at-least-32-chars-long!";

      const token = generateUnsubscribeToken("buyer@retailer.com", "ws_test");
      expect(token).toBeDefined();

      const verification = verifyUnsubscribeToken(token);
      expect(verification.valid).toBe(true);
      expect(verification.email).toBe("buyer@retailer.com");
      expect(verification.workspaceId).toBe("ws_test");
    });

    it("rejects tampered or forged unsubscribe tokens", () => {
      process.env.APP_SECRET = "test-secret-key-at-least-32-chars-long!";

      const token = generateUnsubscribeToken("buyer@retailer.com", "ws_test");
      // Tamper with payload
      const tampered = token.slice(0, -6) + "xyz123";

      const verification = verifyUnsubscribeToken(tampered);
      expect(verification.valid).toBe(false);
    });

    it("includes mailto header by default and excludes one-click header when UNSUBSCRIBE_BASE_URL is not set", () => {
      delete process.env.UNSUBSCRIBE_BASE_URL;

      const mailOptions = buildMailOptions({
        toEmail: "buyer@store.com",
        companyName: "Zen Store",
        product: "Singing Bowls",
        subjectTemplate: "Authentic {{product}} for {{company_name}}",
        bodyTemplate: "Direct handcrafted supply.",
        workspaceId: "ws_1",
        senderName: "Aura Crafts",
        senderEmail: "trade@auracrafts.com",
        senderAddress: "123 Craft Lane, Moradabad",
      });

      const listUnsub = (mailOptions.headers as any)["List-Unsubscribe"];
      expect(listUnsub).toBe("<mailto:trade@auracrafts.com?subject=unsubscribe>");
      expect((mailOptions.headers as any)["List-Unsubscribe-Post"]).toBeUndefined();
      expect(mailOptions.html).not.toContain("exportleads.io");
      expect(mailOptions.html).not.toContain("Authorized Indian Exporter");
      expect(mailOptions.text).toContain("reply with 'unsubscribe'");
    });

    it("includes both mailto and https one-click header when UNSUBSCRIBE_BASE_URL is https", () => {
      process.env.UNSUBSCRIBE_BASE_URL = "https://outreach.auracrafts.com";
      process.env.APP_SECRET = "test-secret-key-at-least-32-chars-long!";

      const mailOptions = buildMailOptions({
        toEmail: "buyer@store.com",
        companyName: "Zen Store",
        product: "Singing Bowls",
        subjectTemplate: "Authentic {{product}} for {{company_name}}",
        bodyTemplate: "Direct handcrafted supply.",
        workspaceId: "ws_1",
        senderName: "Aura Crafts",
        senderEmail: "trade@auracrafts.com",
        senderAddress: "123 Craft Lane, Moradabad",
      });

      const listUnsub = (mailOptions.headers as any)["List-Unsubscribe"];
      expect(listUnsub).toContain("mailto:trade@auracrafts.com?subject=unsubscribe");
      expect(listUnsub).toContain("https://outreach.auracrafts.com/unsubscribe/");
      expect((mailOptions.headers as any)["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
      expect(mailOptions.html).toContain("https://outreach.auracrafts.com/unsubscribe/");
    });
  });
});
