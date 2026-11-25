import { StoredLead } from "./leads-store";

export interface GoogleSheetsSyncOptions {
  webhookUrl?: string;
  leads: Partial<StoredLead>[];
}

export interface GoogleSheetsSyncResult {
  success: boolean;
  syncedCount: number;
  message?: string;
  error?: string;
}

/**
 * Dispatches lead objects to the configured Google Apps Script Web App URL.
 * Automatically follows 302 redirects which Google Apps Script uses for web apps.
 */
export async function syncLeadsToGoogleSheet(
  options: GoogleSheetsSyncOptions
): Promise<GoogleSheetsSyncResult> {
  const webhookUrl =
    options.webhookUrl?.trim() ||
    process.env.GOOGLE_SHEET_WEBHOOK_URL?.trim();

  if (!webhookUrl) {
    return {
      success: false,
      syncedCount: 0,
      error: "No Google Apps Script Webhook URL configured. Please set it in Settings or GOOGLE_SHEET_WEBHOOK_URL.",
    };
  }

  if (options.leads.length === 0) {
    return {
      success: true,
      syncedCount: 0,
      message: "No leads to sync.",
    };
  }

  try {
    const formattedLeads = options.leads.map((l) => ({
      company: l.company || "",
      product: l.product || "Singing Bowls",
      contactName: l.contactName || "",
      email: l.email || "",
      phone: l.phone || "",
      website: l.website || "",
      city: l.city || "",
      state: l.state || "",
      country: l.country || "United States",
      buyerType: l.buyerType || "",
      aiClass: l.aiClass || null,
      aiConfidence: l.aiConfidence,
      emailValid: l.emailValid,
      emailStatus: l.emailStatus || "not_sent",
      source: l.source || "OVERTURE",
      createdAt: l.createdAt || new Date().toISOString(),
    }));

    // Google Apps Script redirects POST requests to an execution output URL.
    // fetch with redirect: "follow" handles this smoothly.
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ leads: formattedLeads }),
      redirect: "follow",
    });

    if (!res.ok) {
      const errText = await res.text();
      return {
        success: false,
        syncedCount: 0,
        error: `Google Apps Script returned HTTP ${res.status}: ${errText.slice(0, 200)}`,
      };
    }

    const data = await res.json().catch(() => ({ status: "success" }));

    if (data.status === "error") {
      return {
        success: false,
        syncedCount: 0,
        error: data.message || "Google Apps Script reported an error",
      };
    }

    return {
      success: true,
      syncedCount: data.addedCount || formattedLeads.length,
      message: `Successfully synced ${data.addedCount || formattedLeads.length} leads to Google Sheets.`,
    };
  } catch (err: any) {
    return {
      success: false,
      syncedCount: 0,
      error: err.message || "Network error while connecting to Google Apps Script",
    };
  }
}
