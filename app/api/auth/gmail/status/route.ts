import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { leadsStore } from "@/lib/leads-store";
import { logger } from "@/lib/logger";

export async function GET(req: NextRequest) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const configured = Boolean(
    clientId &&
    clientSecret &&
    !clientId.includes("your-client-id") &&
    clientId.length > 5
  );

  let connected = false;
  let email: string | null = null;

  if (process.env.DATABASE_URL) {
    try {
      const setting = await prisma.setting.findUnique({ where: { id: "default" } });
      if (setting?.gmailRefreshToken) {
        connected = true;
        email = setting.gmailConnectedEmail || null;
      }
    } catch {}
  }

  if (!connected) {
    const memSettings = leadsStore.getSettings() as any;
    if (memSettings?.gmailRefreshToken) {
      connected = true;
      email = memSettings.gmailConnectedEmail || null;
    }
  }

  return NextResponse.json({
    connected,
    email,
    configured,
  });
}

export async function DELETE(req: NextRequest) {
  try {
    if (process.env.DATABASE_URL) {
      try {
        await prisma.setting.update({
          where: { id: "default" },
          data: {
            gmailRefreshToken: null,
            gmailConnectedEmail: null,
          },
        });
      } catch {}
    }

    leadsStore.updateSettings({
      gmailRefreshToken: undefined,
      gmailConnectedEmail: undefined,
    } as any);

    logger.info("Gmail account disconnected by user");

    return NextResponse.json({
      success: true,
      message: "Gmail disconnected successfully.",
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to disconnect Gmail" },
      { status: 500 }
    );
  }
}
