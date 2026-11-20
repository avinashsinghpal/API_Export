import fs from "fs";
import path from "path";
import crypto from "crypto";
import nodemailer from "nodemailer";
import { logger } from "./logger";
import { leadsStore } from "./leads-store";
import { sendSmtpMessage } from "./smtp";

export interface SendEmailOptions {
  toEmail: string;
  toName?: string;
  companyName: string;
  product: string;
  country?: string;
  state?: string;
  subjectTemplate: string;
  bodyTemplate: string;
  attachmentBuffer?: Buffer;
  attachmentFilename?: string;
  attachmentPath?: string;
  workspaceId: string;
  senderName: string;
  senderEmail: string;
  senderAddress: string;
  unsubscribeBaseUrl?: string;
}

export interface SpamRiskEvaluation {
  score: number; // 0 to 100
  level: "Low" | "Medium" | "High";
  flags: string[];
}

/**
 * Escapes HTML characters in user-provided or interpolated content to prevent XSS.
 */
export function escapeHtml(str?: string): string {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * Escapes HTML characters and converts linebreaks to <br>.
 */
export function textToHtml(text?: string): string {
  return escapeHtml(text).replace(/\r?\n/g, "<br>");
}

/**
 * Calculates spam-risk score based on link count, attachment size,
 * trigger words, missing unsubscribe link, and plain-text alternatives.
 */
export function calculateSpamRisk(input: {
  subject: string;
  body: string;
  hasAttachment: boolean;
  attachmentSizeMB?: number;
  hasUnsubscribe: boolean;
}): SpamRiskEvaluation {
  let score = 5;
  const flags: string[] = [];

  const spamTriggers = [
    "100% free",
    "risk-free",
    "act now",
    "urgent",
    "make money",
    "wire transfer",
    "guarantee",
    "congratulations",
    "winner",
    "no obligation",
    "as seen on",
    "cheap",
    "bonus",
  ];

  const fullText = `${input.subject} ${input.body}`.toLowerCase();
  for (const word of spamTriggers) {
    if (fullText.includes(word)) {
      score += 15;
      flags.push(`Spam trigger keyword: "${word}"`);
    }
  }

  // Link count
  const linkMatches = fullText.match(/https?:\/\//g) || [];
  if (linkMatches.length > 3) {
    score += 15;
    flags.push(`Too many external links (${linkMatches.length})`);
  }

  // Attachment size
  if (input.hasAttachment) {
    score += 10;
    if ((input.attachmentSizeMB || 0) > 4) {
      score += 25;
      flags.push(
        `Large PDF attachment (${input.attachmentSizeMB}MB) may trigger spam filters; recommend hosted catalog link instead.`
      );
    }
  }

  // ALL CAPS words in subject
  const allCapsWords = (input.subject.match(/\b[A-Z]{4,}\b/g) || []).filter(
    (w) => w !== "HTTP" && w !== "HTML" && w !== "LLC"
  );
  if (allCapsWords.length > 0) {
    score += 20;
    flags.push(`ALL CAPS words in subject line (${allCapsWords.join(", ")})`);
  }

  // Missing unsubscribe
  if (!input.hasUnsubscribe) {
    score += 30;
    flags.push("Missing CAN-SPAM compliant unsubscribe link");
  }

  const boundedScore = Math.min(100, Math.max(0, score));
  const level = boundedScore < 30 ? "Low" : boundedScore < 60 ? "Medium" : "High";

  return {
    score: boundedScore,
    level,
    flags,
  };
}

/**
 * Replaces personalization tokens with safe fallbacks and validates unresolved tags.
 * Falls back to "Hello," when contact_name is missing (never "Purchasing Team").
 * Does not invent fake company or product text.
 */
export function mergePersonalizationTokens(
  template: string,
  data: {
    company_name?: string;
    contact_name?: string;
    product?: string;
    country?: string;
    state?: string;
    sender_name?: string;
  }
): { merged: string; unresolved: string[] } {
  let text = template;

  // Contact name handling
  if (data.contact_name && data.contact_name.trim().length > 0) {
    text = text.replace(/{{contact_name}}/g, data.contact_name.trim());
  } else {
    // If preceded by Dear/Hi/Hello, collapse to "Hello,"
    text = text.replace(/(?:Dear|Hi|Hello)\s+{{contact_name}},?/gi, "Hello,");
    // Standalone fallback
    text = text.replace(/{{contact_name}}/g, "Hello,");
  }

  // Company name
  if (data.company_name && data.company_name.trim().length > 0) {
    text = text.replace(/{{company_name}}/g, data.company_name.trim());
  }

  // Product
  if (data.product && data.product.trim().length > 0) {
    text = text.replace(/{{product}}/g, data.product.trim());
  }

  // Sender Name
  if (data.sender_name && data.sender_name.trim().length > 0) {
    text = text.replace(/{{sender_name}}/g, data.sender_name.trim());
  }

  // Location fields
  text = text.replace(/{{country}}/g, data.country?.trim() || "");
  text = text.replace(/{{state}}/g, data.state?.trim() || "");

  // Check remaining {{token}} patterns
  const remainingMatches = text.match(/{{([a-zA-Z0-9_-]+)}}/g) || [];
  return {
    merged: text,
    unresolved: remainingMatches,
  };
}

let inMemoryAppSecret: string | null = null;

/**
 * Retrieves the application HMAC secret from APP_SECRET or generates one.
 */
export function getAppSecret(): string {
  if (process.env.APP_SECRET && process.env.APP_SECRET.trim().length >= 16) {
    return process.env.APP_SECRET.trim();
  }
  if (inMemoryAppSecret) {
    return inMemoryAppSecret;
  }
  const generated = crypto.randomBytes(32).toString("hex");
  inMemoryAppSecret = generated;
  return generated;
}

/**
 * Generates a tamper-proof HMAC-signed unsubscribe token.
 */
export function generateUnsubscribeToken(email: string, workspaceId: string): string {
  const secret = getAppSecret();
  const timestamp = Date.now().toString();
  const payload = `${email.toLowerCase()}:::${workspaceId}:::${timestamp}`;
  const hmac = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return Buffer.from(`${payload}:::${hmac}`).toString("base64url");
}

/**
 * Validates an HMAC-signed unsubscribe token and extracts payload.
 */
export function verifyUnsubscribeToken(
  token: string
): { valid: boolean; email?: string; workspaceId?: string } {
  try {
    const raw = Buffer.from(token, "base64url").toString("utf8");
    const parts = raw.split(":::");
    if (parts.length !== 4) {
      return { valid: false };
    }
    const [email, workspaceId, timestamp, signature] = parts;
    const secret = getAppSecret();
    const payload = `${email.toLowerCase()}:::${workspaceId}:::${timestamp}`;
    const expected = crypto.createHmac("sha256", secret).update(payload).digest("base64url");

    if (crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
      return { valid: true, email, workspaceId };
    }
    return { valid: false };
  } catch {
    return { valid: false };
  }
}

/**
 * Builds standard nodemailer SendMailOptions with HTML escaping,
 * mailto unsubscribe headers, CAN-SPAM compliant postal address,
 * and optional catalog PDF attachment.
 */
export function buildMailOptions(options: SendEmailOptions): nodemailer.SendMailOptions {
  if (!options.companyName) {
    throw new Error("Missing required personalization field: companyName");
  }
  if (!options.product) {
    throw new Error("Missing required personalization field: product");
  }

  const { merged: mergedSubject, unresolved: unresolvedSubject } = mergePersonalizationTokens(
    options.subjectTemplate,
    {
      company_name: options.companyName,
      contact_name: options.toName,
      product: options.product,
      country: options.country,
      state: options.state,
      sender_name: options.senderName,
    }
  );

  const { merged: mergedBody, unresolved: unresolvedBody } = mergePersonalizationTokens(
    options.bodyTemplate,
    {
      company_name: options.companyName,
      contact_name: options.toName,
      product: options.product,
      country: options.country,
      state: options.state,
      sender_name: options.senderName,
    }
  );

  if (unresolvedSubject.length > 0 || unresolvedBody.length > 0) {
    throw new Error(
      `Email contains unresolved personalization tags: ${[
        ...unresolvedSubject,
        ...unresolvedBody,
      ].join(", ")}`
    );
  }

  // Setup Unsubscribe headers & links
  const senderEmail = options.senderEmail || process.env.SMTP_USER || "reply@exportleads.local";
  const mailtoUnsub = `<mailto:${senderEmail}?subject=unsubscribe>`;

  const baseUrl = options.unsubscribeBaseUrl || process.env.UNSUBSCRIBE_BASE_URL || "";
  const hasHttpsUnsub = baseUrl.startsWith("https://");

  let httpsUnsubUrl: string | null = null;
  const unsubHeaders: Record<string, string> = {
    "List-Unsubscribe": mailtoUnsub,
  };

  if (hasHttpsUnsub) {
    const unsubToken = generateUnsubscribeToken(options.toEmail, options.workspaceId);
    httpsUnsubUrl = `${baseUrl.replace(/\/+$/, "")}/unsubscribe/${unsubToken}`;
    unsubHeaders["List-Unsubscribe"] = `<mailto:${senderEmail}?subject=unsubscribe>, <${httpsUnsubUrl}>`;
    unsubHeaders["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }

  // Plain-text body
  const unsubPlainNote = hasHttpsUnsub
    ? `To unsubscribe: ${httpsUnsubUrl} or reply with 'unsubscribe'`
    : "To stop receiving these emails, reply with 'unsubscribe'";

  const plainText = `${mergedBody}\n\n---\n${options.senderName}\n${options.senderAddress}\n${unsubPlainNote}`;

  // HTML body with strict escaping
  const escapedBodyHtml = textToHtml(mergedBody);
  const escapedSenderName = escapeHtml(options.senderName);
  const escapedSenderAddress = escapeHtml(options.senderAddress);

  const unsubHtmlNote = hasHttpsUnsub
    ? `You received this commercial inquiry regarding international B2B supply. <a href="${httpsUnsubUrl}" style="color: #10b981; text-decoration: underline;">One-click Unsubscribe</a> or reply with 'unsubscribe'`
    : "You received this commercial inquiry regarding international B2B supply. To stop receiving these emails, reply with 'unsubscribe'.";

  const htmlBody = `<!DOCTYPE html>
<html>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1a1a1a; line-height: 1.6; font-size: 14px;">
  <div style="margin-bottom: 24px;">
    ${escapedBodyHtml}
  </div>
  <hr style="border: none; border-top: 1px solid #e5e5e5; margin: 24px 0 16px 0;" />
  <footer style="font-size: 11px; color: #666666;">
    <p style="margin: 0 0 4px 0;"><strong>${escapedSenderName}</strong></p>
    <p style="margin: 0 0 6px 0;">Postal Address: ${escapedSenderAddress}</p>
    <p style="margin: 0;">${unsubHtmlNote}</p>
  </footer>
</body>
</html>`;

  // Attachments
  const attachments: any[] = [];
  let finalBuffer = options.attachmentBuffer;
  let finalFilename = options.attachmentFilename;

  if (!finalBuffer && options.attachmentPath && fs.existsSync(options.attachmentPath)) {
    try {
      finalBuffer = fs.readFileSync(options.attachmentPath);
      if (!finalFilename) {
        finalFilename = path.basename(options.attachmentPath);
      }
    } catch (err: any) {
      logger.warn({ path: options.attachmentPath, error: err.message }, "Could not read attachment from path");
    }
  }

  if (finalBuffer && finalFilename) {
    attachments.push({
      filename: finalFilename,
      content: finalBuffer,
      contentType: "application/pdf",
    });
  }

  return {
    from: `"${options.senderName}" <${options.senderEmail}>`,
    to: options.toName ? `"${options.toName}" <${options.toEmail}>` : options.toEmail,
    subject: mergedSubject,
    text: plainText,
    html: htmlBody,
    attachments,
    headers: {
      ...unsubHeaders,
      "X-Entity-Ref-ID": `exportleads-${options.workspaceId}-${Date.now()}`,
    },
  };
}

/**
 * Builds RFC 2822 compliant MIME message string (useful for offline inspection or legacy tests).
 */
export async function buildRfc2822Message(options: SendEmailOptions): Promise<string> {
  const mailOptions = buildMailOptions(options);
  const mailComposer = nodemailer.createTransport({ streamTransport: true });
  const info: any = await mailComposer.sendMail(mailOptions);
  const chunks: Buffer[] = [];
  for await (const chunk of info.message) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Dispatches an email via SMTP. Accepts raw RFC 2822 string, SendEmailOptions, or nodemailer SendMailOptions.
 */
export async function sendEmail(
  options: string | SendEmailOptions | nodemailer.SendMailOptions
): Promise<{ messageId: string; accepted: string[]; rejected: string[]; simulated?: boolean }> {
  let mailOptions: nodemailer.SendMailOptions;
  if (typeof options === "string") {
    // When a raw RFC 2822 MIME string is passed, extract envelope To and From so nodemailer SMTP transport has recipients
    const toMatch = options.match(/^To:\s*(.+)$/im);
    const to = toMatch ? toMatch[1].trim() : undefined;
    const fromMatch = options.match(/^From:\s*(.+)$/im);
    const from = fromMatch ? fromMatch[1].trim() : undefined;
    mailOptions = { raw: options, to, from };
  } else if ("subjectTemplate" in options) {
    mailOptions = buildMailOptions(options as SendEmailOptions);
  } else {
    mailOptions = options as nodemailer.SendMailOptions;
  }

  return sendSmtpMessage(mailOptions);
}

// Backwards compatibility alias for existing tests and callers
export const sendGmailMessage = sendEmail;
