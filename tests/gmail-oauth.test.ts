import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET as getAuthUrl } from "@/app/api/auth/gmail/route";
import { GET as getGmailStatus, DELETE as disconnectGmail } from "@/app/api/auth/gmail/status/route";
import { sendGmailMessage, buildRfc2822Message } from "@/lib/gmail";

describe("Task 1: Gmail OAuth2 Connect Flow & Status", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("returns 400 when Google OAuth credentials are not configured", async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;

    const req = new NextRequest("http://localhost:3000/api/auth/gmail");
    const res = await getAuthUrl(req);
    expect(res.status).toBe(400);

    const data = await res.json();
    expect(data.error).toContain("Google OAuth is not configured");
  });

  it("redirects to Google OAuth consent URL when configured", async () => {
    process.env.GOOGLE_CLIENT_ID = "mock-client-id.apps.googleusercontent.com";
    process.env.GOOGLE_CLIENT_SECRET = "mock-client-secret-123";
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";

    const req = new NextRequest("http://localhost:3000/api/auth/gmail");
    const res = await getAuthUrl(req);

    expect(res.status).toBe(307);
    const location = res.headers.get("location");
    expect(location).toContain("accounts.google.com");
    expect(location).toContain("gmail.send");
  });

  it("reports status configured=false when keys are missing or placeholders", async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;

    const req = new NextRequest("http://localhost:3000/api/auth/gmail/status");
    const res = await getGmailStatus(req);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.configured).toBe(false);
  });

  it("sendGmailMessage throws when not connected and GMAIL_SIMULATE is unset", async () => {
    delete process.env.GMAIL_SIMULATE;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;

    await expect(sendGmailMessage("MIME content")).rejects.toThrow("Gmail is not connected");
  });

  it("sendGmailMessage returns simulation payload when GMAIL_SIMULATE=true", async () => {
    process.env.GMAIL_SIMULATE = "true";

    const result = await sendGmailMessage("MIME content");
    expect(result.messageId).toContain("sim-msg-");
    expect(result.threadId).toContain("sim-thread-");
  });

  it("buildRfc2822Message successfully builds MIME message", async () => {
    const mime = await buildRfc2822Message({
      toEmail: "buyer@example.com",
      companyName: "Sound Haven",
      product: "Singing Bowls",
      country: "United States",
      subjectTemplate: "Authentic {{product}} for {{company_name}}",
      bodyTemplate: "Hello, we supply direct handcrafted {{product}}.",
      workspaceId: "ws-test",
      senderName: "Aura Crafts",
      senderEmail: "export@auracrafts.com",
      senderAddress: "Moradabad, India",
    });

    expect(mime).toContain("Authentic Singing Bowls for Sound Haven");
    expect(mime).toContain("buyer@example.com");
    expect(mime).toContain("List-Unsubscribe");
  });
});
