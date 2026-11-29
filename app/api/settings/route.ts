import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { WorkspaceSettingsSchema } from "@/lib/validations";
import { leadsStore } from "@/lib/leads-store";
import { prisma } from "@/lib/db";
import { getGeoapifyBudgetStatus } from "@/lib/geoapify-quota";
import { getApolloBudgetStatus } from "@/lib/apollo-quota";
import { getProviderStatus } from "@/lib/providers/registry";

function maskKey(key?: string | null): string {
  if (!key || key.length < 5) return "";
  return `••••••••${key.slice(-4)}`;
}

export async function GET(req: NextRequest) {
  try {
    await requireAuth(req);
    const settings = leadsStore.getSettings() as any;

    let dbSetting: any = null;
    if (process.env.DATABASE_URL) {
      try {
        dbSetting = await prisma.setting.findUnique({ where: { id: "default" } });
      } catch {}
    }

    const geoapifyKey = process.env.GEOAPIFY_API_KEY || dbSetting?.geoapifyApiKey;
    const apolloKey = process.env.APOLLO_API_KEY || dbSetting?.apolloApiKey;
    const googleKey = process.env.GOOGLE_PLACES_API_KEY || dbSetting?.googlePlacesApiKey;
    const googleSheetWebhookUrl = process.env.GOOGLE_SHEET_WEBHOOK_URL || dbSetting?.googleSheetWebhookUrl || settings.googleSheetWebhookUrl;
    const googleSheetAutoSync = dbSetting?.googleSheetAutoSync !== undefined ? dbSetting.googleSheetAutoSync : settings.googleSheetAutoSync;

    const [budgetStatus, apolloBudget, providerStatuses] = await Promise.all([
      getGeoapifyBudgetStatus(),
      getApolloBudgetStatus(),
      getProviderStatus(),
    ]);

    return NextResponse.json({
      settings: {
        ...settings,
        geoapifyApiKey: maskKey(geoapifyKey),
        apolloApiKey: maskKey(apolloKey),
        googlePlacesApiKey: maskKey(googleKey),
        googleSheetWebhookUrl: googleSheetWebhookUrl || "",
        googleSheetAutoSync: googleSheetAutoSync !== false,
      },
      providerStatus: providerStatuses,
      geoapifyCreditsToday: {
        limit: budgetStatus.limit,
        used: budgetStatus.used,
        remaining: budgetStatus.remaining,
        resetsAt: budgetStatus.resetsAt,
      },
      apolloCreditsMonth: {
        limit: apolloBudget.limit,
        used: apolloBudget.used,
        remaining: apolloBudget.remaining,
        resetsAt: apolloBudget.resetsAt,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 401 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    await requireAuth(req);
    const body = await req.json();
    const validated = WorkspaceSettingsSchema.parse(body);

    const updated = leadsStore.updateSettings(validated) as any;

    // Persist API keys to SQLite if provided and not masked placeholders
    if (process.env.DATABASE_URL) {
      try {
        const updateData: any = {};
        if (
          validated.geoapifyApiKey &&
          !validated.geoapifyApiKey.includes("••••") &&
          validated.geoapifyApiKey.trim().length >= 5
        ) {
          updateData.geoapifyApiKey = validated.geoapifyApiKey.trim();
        }
        if (
          validated.apolloApiKey &&
          !validated.apolloApiKey.includes("••••") &&
          validated.apolloApiKey.trim().length >= 5
        ) {
          updateData.apolloApiKey = validated.apolloApiKey.trim();
        }
        if (
          validated.googlePlacesApiKey &&
          !validated.googlePlacesApiKey.includes("••••") &&
          validated.googlePlacesApiKey.trim().length >= 10
        ) {
          updateData.googlePlacesApiKey = validated.googlePlacesApiKey.trim();
        }
        if (validated.googleSheetWebhookUrl !== undefined) {
          updateData.googleSheetWebhookUrl = validated.googleSheetWebhookUrl.trim();
        }
        if (validated.googleSheetAutoSync !== undefined) {
          updateData.googleSheetAutoSync = validated.googleSheetAutoSync;
        }

        if (Object.keys(updateData).length > 0) {
          await prisma.setting.upsert({
            where: { id: "default" },
            update: updateData,
            create: {
              id: "default",
              ...updateData,
            },
          });
        }
      } catch (dbErr: any) {
        console.error("Failed to persist setting credentials to database:", dbErr?.message);
      }
    }

    return NextResponse.json({
      success: true,
      settings: {
        ...updated,
        geoapifyApiKey: maskKey(validated.geoapifyApiKey),
        googlePlacesApiKey: maskKey(validated.googlePlacesApiKey),
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to update settings" }, { status: 400 });
  }
}
