import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getGeoapifyBudgetStatus, estimateGeoapifyRequests } from "@/lib/geoapify-quota";
import { getQuotaStatus } from "@/lib/quota-manager";
import { isProviderConfigured } from "@/lib/providers/registry";
import { DiscoverySearchInputSchema } from "@/lib/validations";

export async function GET(req: NextRequest) {
  try {
    await requireAuth(req);

    const [geoapifyStatus, googleStatus, geoapifyConfigured, googleConfigured] = await Promise.all([
      getGeoapifyBudgetStatus(),
      getQuotaStatus("google_places"),
      isProviderConfigured("geoapify"),
      isProviderConfigured("google_places"),
    ]);

    return NextResponse.json({
      overture: {
        configured: true,
        free: true,
      },
      geoapify: {
        ...geoapifyStatus,
        configured: geoapifyConfigured,
      },
      google_places: {
        ...googleStatus,
        configured: googleConfigured,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 401 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAuth(req);
    const body = await req.json();
    const input = DiscoverySearchInputSchema.parse(body);

    const estimate = await estimateGeoapifyRequests(input);
    const budget = await getGeoapifyBudgetStatus();

    return NextResponse.json({
      estimate,
      budget,
      willFit: estimate.totalEstimatedRequests <= budget.remaining,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
