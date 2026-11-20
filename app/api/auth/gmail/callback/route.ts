import { NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import { getGoogleOAuthClient } from "@/lib/gmail";
import { encryptSecret } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { leadsStore } from "@/lib/leads-store";
import { logger } from "@/lib/logger";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");

  if (error || !code) {
    const errorMsg = error || "No authorization code returned from Google";
    logger.error({ error: errorMsg }, "Gmail OAuth authorization denied or failed");

    return new NextResponse(
      `<!DOCTYPE html>
      <html>
        <head><title>Gmail Connection Error</title></head>
        <body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; text-align: center; padding: 50px; background: #0f172a; color: #f8fafc;">
          <h2 style="color: #ef4444;">Authorization Failed</h2>
          <p style="color: #94a3b8;">${errorMsg}</p>
          <button onclick="window.close()" style="margin-top: 20px; padding: 10px 20px; background: #334155; color: white; border: none; border-radius: 6px; cursor: pointer;">
            Close Window
          </button>
        </body>
      </html>`,
      { headers: { "Content-Type": "text/html" } }
    );
  }

  try {
    const oauth2Client = getGoogleOAuthClient();
    const { tokens } = await oauth2Client.getToken(code);
    oauth2Client.setCredentials(tokens);

    let connectedEmail: string | null = null;
    try {
      const oauth2 = google.oauth2({ version: "v2", auth: oauth2Client });
      const userinfo = await oauth2.userinfo.get();
      connectedEmail = userinfo.data.email || null;
    } catch (userInfoErr: any) {
      logger.warn({ error: userInfoErr.message }, "Could not fetch Gmail user profile");
    }

    if (tokens.refresh_token) {
      const encryptedRefreshToken = encryptSecret(tokens.refresh_token);

      // Persist to database if DB configured
      if (process.env.DATABASE_URL) {
        try {
          await prisma.setting.upsert({
            where: { id: "default" },
            update: {
              gmailRefreshToken: encryptedRefreshToken,
              gmailConnectedEmail: connectedEmail,
            },
            create: {
              id: "default",
              gmailRefreshToken: encryptedRefreshToken,
              gmailConnectedEmail: connectedEmail,
            },
          });
        } catch (dbErr: any) {
          logger.error({ error: dbErr.message }, "Failed to save Gmail token to database");
        }
      }

      // Also persist to leadsStore memory
      leadsStore.updateSettings({
        gmailRefreshToken: encryptedRefreshToken,
        gmailConnectedEmail: connectedEmail || undefined,
      } as any);

      logger.info({ email: connectedEmail }, "Gmail successfully connected via OAuth2");
    }

    return new NextResponse(
      `<!DOCTYPE html>
      <html>
        <head><title>Gmail Connected</title></head>
        <body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; text-align: center; padding: 50px; background: #0f172a; color: #f8fafc;">
          <h2 style="color: #10b981;">Gmail Connected Successfully!</h2>
          <p style="color: #94a3b8;">Account: <strong>${connectedEmail || "Authorized Google Account"}</strong></p>
          <p style="color: #64748b; font-size: 13px;">This window will close automatically...</p>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: "GMAIL_OAUTH_SUCCESS", email: "${connectedEmail || ""}" }, "*");
            }
            setTimeout(function() { window.close(); }, 1200);
          </script>
        </body>
      </html>`,
      { headers: { "Content-Type": "text/html" } }
    );
  } catch (exchangeErr: any) {
    logger.error({ error: exchangeErr.message }, "Failed to exchange authorization code for tokens");
    return new NextResponse(
      `<!DOCTYPE html>
      <html>
        <head><title>Gmail Connection Error</title></head>
        <body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; text-align: center; padding: 50px; background: #0f172a; color: #f8fafc;">
          <h2 style="color: #ef4444;">Token Exchange Failed</h2>
          <p style="color: #94a3b8;">${exchangeErr.message || "An error occurred while connecting Gmail."}</p>
          <button onclick="window.close()" style="margin-top: 20px; padding: 10px 20px; background: #334155; color: white; border: none; border-radius: 6px; cursor: pointer;">
            Close Window
          </button>
        </body>
      </html>`,
      { headers: { "Content-Type": "text/html" } }
    );
  }
}
