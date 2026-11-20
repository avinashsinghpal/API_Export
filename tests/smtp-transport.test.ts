import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  getSmtpStatus,
  classifySmtpError,
  redactSecrets,
  maskEmail,
  sendSmtpMessage,
  verifySmtp,
  EmailNotConfiguredError,
  resetSmtpTransporter,
} from "@/lib/smtp";
import nodemailer from "nodemailer";

vi.mock("nodemailer", () => {
  const sendMailMock = vi.fn();
  const verifyMock = vi.fn();
  const closeMock = vi.fn();
  const createTransportMock = vi.fn(() => ({
    sendMail: sendMailMock,
    verify: verifyMock,
    close: closeMock,
  }));

  return {
    default: {
      createTransport: createTransportMock,
    },
  };
});

describe("Task 1: SMTP Transport & Error Classification", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    resetSmtpTransporter();
    vi.clearAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetSmtpTransporter();
  });

  describe("Status & Secret Redaction", () => {
    it("reports configured=false when SMTP credentials are unset", () => {
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASS;

      const status = getSmtpStatus();
      expect(status.configured).toBe(false);
      expect(status.maskedUser).toBe("");
    });

    it("reports configured=true and masks username when credentials are set", () => {
      process.env.SMTP_USER = "exporter.trade@gmail.com";
      process.env.SMTP_PASS = "abcd efgh ijkl mnop";

      const status = getSmtpStatus();
      expect(status.configured).toBe(true);
      expect(status.host).toBe("smtp.gmail.com");
      expect(status.port).toBe(587);
      expect(status.secure).toBe(false);
      expect(status.maskedUser).toBe("ex••••••@gmail.com");
    });

    it("redacts SMTP_PASS and SMTP_USER from text strings", () => {
      process.env.SMTP_USER = "exporter@gmail.com";
      process.env.SMTP_PASS = "supersecretapppass";

      const raw = "Error connecting with user exporter@gmail.com and password supersecretapppass";
      const cleaned = redactSecrets(raw);

      expect(cleaned).not.toContain("supersecretapppass");
      expect(cleaned).not.toContain("exporter@gmail.com");
      expect(cleaned).toContain("[REDACTED_PASSWORD]");
      expect(cleaned).toContain("[REDACTED_USER]");
    });

    it("maskEmail correctly masks varied email formats", () => {
      expect(maskEmail("ab@gmail.com")).toBe("a*@gmail.com");
      expect(maskEmail("trade.dept@gmail.com")).toBe("tr••••••@gmail.com");
      expect(maskEmail("")).toBe("");
    });
  });

  describe("Error Classification", () => {
    it("classifies 535 and 534 as AUTH", () => {
      const err535 = { responseCode: 535, message: "5.7.8 Username and Password not accepted" };
      const classified535 = classifySmtpError(err535);
      expect(classified535.category).toBe("AUTH");
      expect(classified535.actionableGuidance).toContain("myaccount.google.com/apppasswords");

      const err534 = { message: "534-5.7.9 Application-specific password required" };
      const classified534 = classifySmtpError(err534);
      expect(classified534.category).toBe("AUTH");
    });

    it("classifies 550-5.4.5 as QUOTA", () => {
      const errQuota = { responseCode: 550, message: "5.4.5 Daily sending quota exceeded" };
      const classified = classifySmtpError(errQuota);
      expect(classified.category).toBe("QUOTA");
      expect(classified.actionableGuidance).toContain("quota");
    });

    it("classifies 530 STARTTLS as TLS", () => {
      const errTls = { responseCode: 530, message: "5.7.0 Must issue a STARTTLS command first" };
      const classified = classifySmtpError(errTls);
      expect(classified.category).toBe("TLS");
      expect(classified.actionableGuidance).toContain("TLS");
    });

    it("classifies 5.1.1 user unknown as HARD_BOUNCE", () => {
      const errBounce = { responseCode: 550, message: "5.1.1 The email account that you tried to reach does not exist" };
      const classified = classifySmtpError(errBounce);
      expect(classified.category).toBe("HARD_BOUNCE");
    });

    it("classifies connection resets and 4xx as TRANSIENT", () => {
      const errTimeout = { code: "ETIMEDOUT", message: "connect ETIMEDOUT 142.250.185.108:587" };
      const classified = classifySmtpError(errTimeout);
      expect(classified.category).toBe("TRANSIENT");
      expect(classified.actionableGuidance).toContain("retry");
    });
  });

  describe("Sending & Verification", () => {
    it("throws EmailNotConfiguredError when credentials are missing and not in dry-run mode", async () => {
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASS;
      delete process.env.EMAIL_DRY_RUN;

      await expect(
        sendSmtpMessage({
          to: "buyer@example.com",
          subject: "Test",
          text: "Body",
        })
      ).rejects.toThrow(EmailNotConfiguredError);
    });

    it("simulates email delivery without SMTP call when EMAIL_DRY_RUN=true", async () => {
      process.env.EMAIL_DRY_RUN = "true";

      const res = await sendSmtpMessage({
        to: "buyer@example.com",
        subject: "Test Dry Run",
        text: "Body",
      });

      expect(res.simulated).toBe(true);
      expect(res.messageId).toContain("dry-run-");
      expect(res.accepted).toContain("buyer@example.com");
      expect(nodemailer.createTransport).not.toHaveBeenCalled();
    });

    it("sends via nodemailer when configured, enforces SMTP_USER as From, and sets Reply-To", async () => {
      process.env.SMTP_USER = "exporter@gmail.com";
      process.env.SMTP_PASS = "mypassword123456";

      const mockTransporter = {
        sendMail: vi.fn().mockResolvedValue({
          messageId: "<msg-1234@gmail.com>",
          accepted: ["buyer@example.com"],
          rejected: [],
        }),
        verify: vi.fn().mockResolvedValue(true),
        close: vi.fn(),
      };
      (nodemailer.createTransport as any).mockReturnValue(mockTransporter);

      const res = await sendSmtpMessage({
        from: '"Aura Crafts" <different-sender@auracrafts.com>',
        to: "buyer@example.com",
        subject: "B2B Catalog",
        text: "Hello",
      });

      expect(res.messageId).toBe("<msg-1234@gmail.com>");
      expect(res.accepted).toContain("buyer@example.com");

      // Verify From envelope was rewritten to SMTP_USER while preserving display name
      const callArgs = mockTransporter.sendMail.mock.calls[0][0];
      expect(callArgs.from).toBe('"Aura Crafts" <exporter@gmail.com>');
      expect(callArgs.replyTo).toBe("different-sender@auracrafts.com");
    });

    it("verifySmtp returns ok:false with actionable error when credentials missing", async () => {
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASS;

      const res = await verifySmtp();
      expect(res.ok).toBe(false);
      expect(res.errorCategory).toBe("AUTH");
      expect(res.guidance).toContain("SMTP_USER");
    });

    it("verifySmtp returns ok:true when nodemailer verify succeeds", async () => {
      process.env.SMTP_USER = "exporter@gmail.com";
      process.env.SMTP_PASS = "mypassword123456";

      const mockTransporter = {
        sendMail: vi.fn(),
        verify: vi.fn().mockResolvedValue(true),
        close: vi.fn(),
      };
      (nodemailer.createTransport as any).mockReturnValue(mockTransporter);

      const res = await verifySmtp();
      expect(res.ok).toBe(true);
      expect(res.latencyMs).toBeGreaterThanOrEqual(0);
    });
  });
});
