import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getGeoapifyBudgetStatus, estimateGeoapifyRequests } from "@/lib/geoapify-quota";
import { getApolloBudgetStatus } from "@/lib/apollo-quota";
import { getQuotaStatus } from "@/lib/quota-manager";
import { isProviderConfigured } from "@/lib/providers/registry";
import { isApolloPlanInaccessible } from "@/lib/providers/apollo";
import { DiscoverySearchInputSchema } from "@/lib/validations";

export async function GET(req: NextRequest) {
  try {
    await requireAuth(req);

    const [geoapifyStatus, apolloStatus, googleStatus, geoapifyConfigured, googleConfigured, apolloConfigured] = await Promise.all([
      getGeoapifyBudgetStatus(),
      getApolloBudgetStatus(),
      getQuotaStatus("google_places"),
      isProviderConfigured("geoapify"),
      isProviderConfigured("google_places"),
      isProviderConfigured("apollo"),
    ]);

    return NextResponse.json({
      overture: {
        configured: true,
        free: true,
      },
      apollo: {
        ...apolloStatus,
        configured: apolloConfigured && !isApolloPlanInaccessible(),
        badge: isApolloPlanInaccessible() ? "Needs paid plan" : undefined,
        needsPaidPlan: isApolloPlanInaccessible(),
        free: false,
        searchCredits: 0,
        enrichCreditCost: 1,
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
