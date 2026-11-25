import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { leadsStore } from "@/lib/leads-store";
import { syncLeadsToGoogleSheet } from "@/lib/google-sheets";
import { prisma } from "@/lib/db";

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    const body = await req.json().catch(() => ({}));

    // Retrieve settings
    const settings = leadsStore.getSettings() as any;
    let webhookUrl = body.webhookUrl || settings.googleSheetWebhookUrl || process.env.GOOGLE_SHEET_WEBHOOK_URL;

    if (process.env.DATABASE_URL && !webhookUrl) {
      try {
        const dbSetting = await prisma.setting.findUnique({ where: { id: "default" } });
        if (dbSetting?.googleSheetWebhookUrl) {
          webhookUrl = dbSetting.googleSheetWebhookUrl;
        }
      } catch {}
    }

    if (!webhookUrl) {
      return NextResponse.json(
        {
          error: "Google Apps Script Webhook URL is not configured. Please provide it in Settings > Integrations.",
        },
        { status: 400 }
      );
    }

    let leadsToSync = [];
    if (body.leadIds && Array.isArray(body.leadIds) && body.leadIds.length > 0) {
      // Sync specific selected leads
      leadsToSync = body.leadIds
        .map((id: string) => leadsStore.getLead(id, auth.workspaceId))
        .filter(Boolean);
    } else {
      // Sync filtered leads or all leads
      const result = leadsStore.listLeads(auth.workspaceId, {
        product: body.product !== "all" ? body.product : undefined,
        filter: body.filter !== "all" ? body.filter : undefined,
        search: body.search,
        limit: 5000,
      });
      leadsToSync = result.leads;
    }

    if (leadsToSync.length === 0) {
      return NextResponse.json({
        success: true,
        syncedCount: 0,
        message: "No leads found to sync.",
      });
    }

    const syncResult = await syncLeadsToGoogleSheet({
      webhookUrl,
      leads: leadsToSync,
    });

    if (!syncResult.success) {
      return NextResponse.json(
        { error: syncResult.error || "Failed to sync to Google Sheet" },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      syncedCount: syncResult.syncedCount,
      message: syncResult.message,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
