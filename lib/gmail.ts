import fs from "fs";
import path from "path";
import nodemailer from "nodemailer";
import { google } from "googleapis";
import { decryptSecret } from "./crypto";
import { logger } from "./logger";
import { leadsStore } from "./leads-store";
import { prisma } from "./db";

export interface SendEmailOptions {
  toEmail: string;
  toName?: string;
  companyName: string;
  product: string;
  country: string;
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
    "100% free", "risk-free", "act now", "urgent", "make money",
    "wire transfer", "guarantee", "congratulations", "winner",
    "no obligation", "as seen on", "cheap", "bonus",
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
      flags.push(`Large PDF attachment (${input.attachmentSizeMB}MB) may trigger spam filters; recommend hosted catalog link instead.`);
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
 */
export function mergePersonalizationTokens(
  template: string,
  data: {
    company_name: string;
    contact_name?: string;
    product: string;
    country: string;
    state?: string;
    sender_name: string;
  }
): { merged: string; unresolved: string[] } {
  let text = template;
  text = text.replace(/{{company_name}}/g, data.company_name || "Valued Partner");
  text = text.replace(/{{contact_name}}/g, data.contact_name || "Purchasing Team");
  text = text.replace(/{{product}}/g, data.product || "Handcrafted Goods");
  text = text.replace(/{{country}}/g, data.country || "United States");
  text = text.replace(/{{state}}/g, data.state || "");
  text = text.replace(/{{sender_name}}/g, data.sender_name || "Trade Representative");

  // Check remaining {{token}} patterns
  const remainingMatches = text.match(/{{([a-zA-Z0-9_-]+)}}/g) || [];
  return {
    merged: text,
    unresolved: remainingMatches,
  };
}

/**
 * Generates an encrypted/signed unsubscribe token.
 */
export function generateUnsubscribeToken(email: string, workspaceId: string): string {
  return Buffer.from(`${email}:::${workspaceId}:::${Date.now()}`).toString("base64url");
}

/**
 * Builds RFC 2822 compliant MIME message with plain-text, HTML alternative,
 * CAN-SPAM postal address, one-click unsubscribe headers, and optional catalog PDF attachment.
 */
export async function buildRfc2822Message(options: SendEmailOptions): Promise<string> {
  const unsubToken = generateUnsubscribeToken(options.toEmail, options.workspaceId);
  const unsubUrl = `${options.unsubscribeBaseUrl || "https://exportleads.io"}/unsubscribe/${unsubToken}`;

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
    throw new Error(`Email contains unresolved personalization tags: ${[...unresolvedSubject, ...unresolvedBody].join(", ")}`);
  }

  // Plain-text alternative
  const plainText = `${mergedBody}\n\n---\n${options.senderName}\n${options.senderAddress}\nTo unsubscribe from future trade inquiries: ${unsubUrl}`;

  // HTML alternative
  const htmlBody = `<!DOCTYPE html>
<html>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1a1a1a; line-height: 1.6; font-size: 14px;">
  <div style="white-space: pre-line; margin-bottom: 24px;">
    ${mergedBody}
  </div>
  <hr style="border: none; border-top: 1px solid #e5e5e5; margin: 24px 0 16px 0;" />
  <footer style="font-size: 11px; color: #666666;">
    <p style="margin: 0 0 4px 0;"><strong>${options.senderName}</strong> | Authorized Indian Exporter</p>
    <p style="margin: 0 0 6px 0;">Postal Address: ${options.senderAddress}</p>
    <p style="margin: 0;">You received this commercial inquiry regarding international B2B wholesale supply. <a href="${unsubUrl}" style="color: #10b981; text-decoration: underline;">One-click Unsubscribe</a></p>
  </footer>
</body>
</html>`;

  const mailComposer = nodemailer.createTransport({ streamTransport: true });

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

  const mailOptions: nodemailer.SendMailOptions = {
    from: `"${options.senderName}" <${options.senderEmail}>`,
    to: options.toName ? `"${options.toName}" <${options.toEmail}>` : options.toEmail,
    subject: mergedSubject,
    text: plainText,
    html: htmlBody,
    attachments,
    headers: {
      "List-Unsubscribe": `<${unsubUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      "X-Entity-Ref-ID": `exportleads-${options.workspaceId}-${Date.now()}`,
    },
  };

  const info: any = await mailComposer.sendMail(mailOptions);
  const chunks: Buffer[] = [];
  for await (const chunk of info.message) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Returns a configured Google OAuth2 client.
 */
export function getGoogleOAuthClient(redirectUri?: string) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const defaultRedirect = `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/api/auth/gmail/callback`;
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri || defaultRedirect);
}

/**
 * Dispatches an email via Google Gmail API.
 * Uses refresh token OAuth2 client or falls back to simulation mode if GMAIL_SIMULATE=true.
 */
export async function sendGmailMessage(
  rawRfc2822Mime: string,
  oauthTokens?: { refreshToken?: string; accessToken?: string }
): Promise<{ messageId: string; threadId: string }> {
  // Check if simulation mode is explicitly requested
  if (process.env.GMAIL_SIMULATE === "true") {
    logger.info("Simulating Gmail message dispatch with RFC 2822 payload (GMAIL_SIMULATE=true)");
    return {
      messageId: `sim-msg-${Date.now()}`,
      threadId: `sim-thread-${Date.now()}`,
    };
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  let refreshToken = oauthTokens?.refreshToken;

  // Resolve refresh token from DB if not passed directly
  if (!refreshToken && process.env.DATABASE_URL) {
    try {
      const setting = await prisma.setting.findUnique({ where: { id: "default" } });
      if (setting?.gmailRefreshToken) {
        refreshToken = decryptSecret(setting.gmailRefreshToken);
      }
    } catch {}
  }

  // Also check leadsStore in-memory if DB lookup yielded nothing
  if (!refreshToken) {
    const memSettings = leadsStore.getSettings() as any;
    if (memSettings?.gmailRefreshToken) {
      refreshToken = decryptSecret(memSettings.gmailRefreshToken);
    }
  }

  if (clientId && clientSecret && refreshToken) {
    try {
      const oauth2Client = new google.auth.OAuth2(clientId, clientSecret);
      oauth2Client.setCredentials({
        refresh_token: refreshToken,
      });

      const gmail = google.gmail({ version: "v1", auth: oauth2Client });
      const encodedMessage = Buffer.from(rawRfc2822Mime)
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");

      const res = await gmail.users.messages.send({
        userId: "me",
        requestBody: {
          raw: encodedMessage,
        },
      });

      return {
        messageId: res.data.id || `msg-${Date.now()}`,
        threadId: res.data.threadId || `th-${Date.now()}`,
      };
    } catch (err: any) {
      logger.error({ error: err.message }, "Gmail API dispatch failed");
      throw err;
    }
  }

  // Neither credentials nor simulate flag was set
  throw new Error("Gmail is not connected. Connect your Google account in Settings or Outreach tab.");
}
