import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { leadsStore } from "@/lib/leads-store";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { executeDiscoveryRun } from "@/lib/discovery-runner";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);

    // Retrieve from Prisma first
    try {
      const dbRuns = await prisma.discoveryRun.findMany({
        orderBy: { startedAt: "desc" },
        take: 10,
        include: {
          logs: {
            take: 5,
            orderBy: { ts: "desc" },
          },
        },
      });

      if (dbRuns && dbRuns.length > 0) {
        const mapped = dbRuns.map((r) => {
          let parsed: any = {};
          try {
            parsed = JSON.parse(r.params || "{}");
          } catch {}
          return {
            id: r.id,
            workspaceId: auth.workspaceId,
            product: parsed.product || "Singing Bowls",
            category: parsed.category || "Home Decor",
            country: parsed.country || "United States",
            state: parsed.state || null,
            city: parsed.city || null,
            sources: parsed.sources || ["Geoapify (OpenStreetMap)"],
            leadsFound: r.foundCount,
            duplicatesBlocked: r.duplicatesCount,
            invalidCount: 0,
            b2bCount: Math.max(0, r.foundCount - 1),
            costCredits: 0,
            status: r.status.toLowerCase(),
            date: r.startedAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
            funnel: parsed.funnel || null,
            logs: r.logs.map((l) => ({
              id: l.id,
              level: l.level.toLowerCase(),
              message: l.message,
              timestamp: l.ts.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" }),
            })),
          };
        });
        return NextResponse.json({ runs: mapped });
      }
    } catch {}

    const runs = leadsStore.listDiscoveryRuns(auth.workspaceId);
    return NextResponse.json({ runs });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 401 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    const body = await req.json();

    const result = await executeDiscoveryRun(auth.workspaceId, body);

    return NextResponse.json({
      run: result.run,
      leads: result.leads,
      funnel: result.funnel,
      message: `Discovered ${result.leads.length} candidate B2B leads. Blocked ${result.duplicatesBlocked} duplicate companies.`,
    });
  } catch (err: any) {
    logger.error({ error: err.message }, "Discovery run API error");
    return NextResponse.json({ error: err.message || "Failed to execute discovery run" }, { status: 400 });
  }
}
