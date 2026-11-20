import nodemailer from "nodemailer";
import { logger } from "./logger";

export type SmtpErrorCategory = "AUTH" | "QUOTA" | "TLS" | "TRANSIENT" | "HARD_BOUNCE" | "OTHER";

export interface ClassifiedSmtpError {
  category: SmtpErrorCategory;
  message: string;
  originalCode?: string | number;
  actionableGuidance: string;
}

export class EmailNotConfiguredError extends Error {
  constructor(
    message = "Email is not configured. Add SMTP_USER and SMTP_PASS (Gmail app password) to .env.local."
  ) {
    super(message);
    this.name = "EmailNotConfiguredError";
  }
}

/**
 * Redacts SMTP secrets from strings to prevent accidental leakage in logs and errors.
 */
export function redactSecrets(text: string): string {
  if (!text) return "";
  let redacted = text;
  const pass = process.env.SMTP_PASS;
  if (pass && pass.length > 0) {
    redacted = redacted.split(pass).join("[REDACTED_PASSWORD]");
  }
  const user = process.env.SMTP_USER;
  if (user && user.length > 0) {
    redacted = redacted.split(user).join("[REDACTED_USER]");
  }
  return redacted;
}

/**
 * Masks an email address for safe display in UI/API responses.
 */
export function maskEmail(email?: string): string {
  if (!email || !email.includes("@")) return "";
  const [local, domain] = email.split("@");
  if (local.length <= 2) {
    return `${local[0]}*@${domain}`;
  }
  return `${local.slice(0, 2)}${"•".repeat(Math.min(6, local.length - 2))}@${domain}`;
}

/**
 * Classifies SMTP errors into actionable categories.
 */
export function classifySmtpError(err: any): ClassifiedSmtpError {
  const code = err?.responseCode || err?.code || "";
  const rawMsg = err?.message || "";
  const fullText = `${code} ${rawMsg}`.toLowerCase();

  // AUTH (535, 534-5.7.9, invalid credentials)
  if (
    code === 535 ||
    code === 534 ||
    fullText.includes("535") ||
    fullText.includes("534") ||
    fullText.includes("5.7.8") ||
    fullText.includes("5.7.9") ||
    fullText.includes("invalid credentials") ||
    fullText.includes("username and password not accepted") ||
    fullText.includes("badcredentials") ||
    fullText.includes("application-specific password required")
  ) {
    return {
      category: "AUTH",
      message: "Gmail rejected the app password",
      originalCode: code,
      actionableGuidance:
        "Gmail rejected the app password — create a new 16-character App Password at myaccount.google.com/apppasswords and update SMTP_PASS in .env.local.",
    };
  }

  // QUOTA (550-5.4.5, "daily sending quota")
  if (
    fullText.includes("5.4.5") ||
    fullText.includes("daily sending quota") ||
    fullText.includes("sending quota") ||
    fullText.includes("daily user sending quota exceeded") ||
    fullText.includes("daily sending limit")
  ) {
    return {
      category: "QUOTA",
      message: "Gmail daily sending quota exceeded",
      originalCode: code,
      actionableGuidance:
        "Gmail daily sending quota reached. Free Gmail accounts allow approx 500 emails/24h. Wait 24 hours before sending more.",
    };
  }

  // TLS (530-5.7.0, STARTTLS)
  if (
    code === 530 ||
    fullText.includes("530") ||
    fullText.includes("5.7.0") ||
    fullText.includes("starttls") ||
    fullText.includes("must issue a starttls") ||
    fullText.includes("tls negotiation")
  ) {
    return {
      category: "TLS",
      message: "TLS negotiation failed",
      originalCode: code,
      actionableGuidance:
        "TLS negotiation failed. Ensure port 587 with STARTTLS or port 465 with SSL is configured.",
    };
  }

  // HARD_BOUNCE (5.1.x, 550 user unknown, mailbox unavailable)
  if (
    fullText.includes("5.1.1") ||
    fullText.includes("5.1.2") ||
    fullText.includes("5.1.3") ||
    fullText.includes("user unknown") ||
    fullText.includes("no such user") ||
    fullText.includes("recipient rejected") ||
    fullText.includes("mailbox unavailable") ||
    fullText.includes("does not exist") ||
    fullText.includes("address rejected")
  ) {
    return {
      category: "HARD_BOUNCE",
      message: "Recipient address rejected or mailbox does not exist",
      originalCode: code,
      actionableGuidance:
        "Recipient mailbox does not exist or was rejected by the receiving mail server.",
    };
  }

  // TRANSIENT (4xx, timeouts, ECONNRESET)
  if (
    String(code).startsWith("4") ||
    fullText.includes("econnreset") ||
    fullText.includes("etimedout") ||
    fullText.includes("esockettimedout") ||
    fullText.includes("enotfound") ||
    fullText.includes("eai_again") ||
    fullText.includes("connection closed") ||
    fullText.includes("timeout")
  ) {
    return {
      category: "TRANSIENT",
      message: "Temporary network or server timeout",
      originalCode: code,
      actionableGuidance:
        "Temporary connection error. The campaign runner will automatically retry with exponential backoff.",
    };
  }

  // OTHER
  return {
    category: "OTHER",
    message: redactSecrets(rawMsg || "Unknown SMTP error"),
    originalCode: code,
    actionableGuidance: redactSecrets(
      rawMsg ? `SMTP send failed: ${rawMsg}` : "SMTP send failed. Verify your SMTP settings."
    ),
  };
}

/**
 * Returns SMTP connection and configuration status.
 */
export function getSmtpStatus(): {
  configured: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  maskedUser: string;
  dryRun: boolean;
  dailyLimit: number;
  warmup: boolean;
} {
  const host = process.env.SMTP_HOST || "smtp.gmail.com";
  const port = parseInt(process.env.SMTP_PORT || "587", 10);
  const secure = process.env.SMTP_SECURE === "true" || port === 465;
  const user = process.env.SMTP_USER || "";
  const pass = process.env.SMTP_PASS || "";
  const dryRun = process.env.EMAIL_DRY_RUN === "true" || process.env.GMAIL_SIMULATE === "true";
  const configured = Boolean(user && pass && user.trim().length > 3 && pass.trim().length > 3);

  const rawLimit = parseInt(process.env.SMTP_DAILY_LIMIT || "100", 10);
  const dailyLimit = Math.min(400, Math.max(1, isNaN(rawLimit) ? 100 : rawLimit));
  const warmup = process.env.SMTP_WARMUP !== "false";

  return {
    configured,
    host,
    port,
    secure,
    user: configured ? user : "",
    maskedUser: configured ? maskEmail(user) : "",
    dryRun,
    dailyLimit,
    warmup,
  };
}

declare global {
  // eslint-disable-next-line no-var
  var __smtpTransporter: nodemailer.Transporter | undefined;
}

/**
 * Global singleton pooled transporter.
 */
export function getSmtpTransporter(): nodemailer.Transporter {
  if (!globalThis.__smtpTransporter) {
    const host = process.env.SMTP_HOST || "smtp.gmail.com";
    const port = parseInt(process.env.SMTP_PORT || "587", 10);
    const secure = process.env.SMTP_SECURE === "true" || port === 465;
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    globalThis.__smtpTransporter = nodemailer.createTransport({
      host,
      port,
      secure,
      requireTLS: port === 587,
      pool: true,
      maxConnections: 1,
      maxMessages: 100,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      auth: user && pass ? { user, pass } : undefined,
      tls: {
        minVersion: "TLSv1.2",
      },
    });
  }
  return globalThis.__smtpTransporter;
}

/**
 * Clears the singleton transporter (useful for testing and configuration changes).
 */
export function resetSmtpTransporter(): void {
  if (globalThis.__smtpTransporter) {
    try {
      globalThis.__smtpTransporter.close();
    } catch {}
    globalThis.__smtpTransporter = undefined;
  }
}

/**
 * Verifies live SMTP credentials using transporter.verify().
 */
export async function verifySmtp(): Promise<{
  ok: boolean;
  latencyMs: number;
  error?: string;
  errorCategory?: SmtpErrorCategory;
  guidance?: string;
}> {
  const status = getSmtpStatus();
  if (!status.configured) {
    return {
      ok: false,
      latencyMs: 0,
      error: "SMTP credentials not configured. Please set SMTP_USER and SMTP_PASS in .env.local",
      errorCategory: "AUTH",
      guidance:
        "Add your Gmail address (SMTP_USER) and 16-character App Password (SMTP_PASS) to .env.local.",
    };
  }

  const start = Date.now();
  const transporter = getSmtpTransporter();

  try {
    await transporter.verify();
    return {
      ok: true,
      latencyMs: Date.now() - start,
    };
  } catch (err: any) {
    const classified = classifySmtpError(err);
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: redactSecrets(err.message || "Failed to verify SMTP connection"),
      errorCategory: classified.category,
      guidance: classified.actionableGuidance,
    };
  }
}

/**
 * Sends an email message via SMTP with strict secret redaction and dry-run support.
 */
export async function sendSmtpMessage(mailOptions: nodemailer.SendMailOptions): Promise<{
  messageId: string;
  accepted: string[];
  rejected: string[];
  simulated?: boolean;
}> {
  const status = getSmtpStatus();

  if (status.dryRun) {
    logger.info(
      {
        to: mailOptions.to,
        from: mailOptions.from,
        subject: mailOptions.subject,
        dryRun: true,
      },
      "EMAIL_DRY_RUN=true: simulated email dispatch (no SMTP network traffic)"
    );
    return {
      messageId: `dry-run-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      accepted: Array.isArray(mailOptions.to)
        ? (mailOptions.to as string[])
        : [String(mailOptions.to || "")],
      rejected: [],
      simulated: true,
    };
  }

  if (!status.configured) {
    throw new EmailNotConfiguredError();
  }

  const transporter = getSmtpTransporter();

  // Enforce envelope From using SMTP_USER (Gmail requires this)
  const finalOptions: nodemailer.SendMailOptions = { ...mailOptions };

  // If raw RFC 2822 message is provided without explicit to, extract it from headers
  if (finalOptions.raw && !finalOptions.to) {
    const rawStr = String(finalOptions.raw);
    const toMatch = rawStr.match(/^To:\s*(.+)$/im);
    if (toMatch) {
      finalOptions.to = toMatch[1].trim();
    }
  }
  if (status.user) {
    const existingFrom = String(mailOptions.from || "");
    const nameMatch = existingFrom.match(/^"?([^"<]+)"?\s*<([^>]+)>/);
    const displayName = nameMatch ? nameMatch[1].trim() : "";
    const originalSenderEmail = nameMatch ? nameMatch[2].trim() : existingFrom.trim();

    if (displayName) {
      finalOptions.from = `"${displayName}" <${status.user}>`;
    } else {
      finalOptions.from = status.user;
    }

    // If Settings senderEmail differs from SMTP_USER, set Reply-To
    if (originalSenderEmail && originalSenderEmail.toLowerCase() !== status.user.toLowerCase()) {
      if (!finalOptions.replyTo) {
        finalOptions.replyTo = originalSenderEmail;
      }
    }
  }

  try {
    const info = await transporter.sendMail(finalOptions);
    logger.info(
      {
        messageId: info.messageId,
        accepted: info.accepted,
        rejected: info.rejected,
      },
      "Dispatched email via SMTP"
    );
    return {
      messageId: info.messageId,
      accepted: (info.accepted || []).map(String),
      rejected: (info.rejected || []).map(String),
    };
  } catch (err: any) {
    const classified = classifySmtpError(err);
    logger.error(
      {
        category: classified.category,
        error: redactSecrets(err.message || ""),
      },
      "SMTP dispatch failed"
    );
    const sanitizedError = new Error(classified.actionableGuidance);
    (sanitizedError as any).category = classified.category;
    (sanitizedError as any).originalMessage = redactSecrets(err.message || "");
    throw sanitizedError;
  }
}
