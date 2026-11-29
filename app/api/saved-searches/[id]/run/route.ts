import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { executeDiscoveryRun } from "@/lib/discovery-runner";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth(req);
    const { id } = await params;

    if (!process.env.DATABASE_URL) {
      return NextResponse.json({ error: "Database not configured" }, { status: 500 });
    }

    const savedSearch = await prisma.savedSearch.findUnique({
      where: { id },
    });

    if (!savedSearch) {
      return NextResponse.json({ error: "Saved search not found" }, { status: 404 });
    }

    const input = JSON.parse(savedSearch.input);
    const providers = JSON.parse(savedSearch.providers);

    // Run discovery execution with input and providers
    const discoveryPayload = {
      ...input,
      providers: providers && providers.length > 0 ? providers : ["apollo", "overture"],
    };

    const runResult = await executeDiscoveryRun(auth.workspaceId, discoveryPayload);

    // Update saved search stats
    await prisma.savedSearch.update({
      where: { id },
      data: {
        lastRunAt: new Date(),
        lastLeadsFound: runResult.newLeadsCount,
      },
    });

    return NextResponse.json({
      success: true,
      message: `Run complete: ${runResult.newLeadsCount} new leads discovered.`,
      newLeadsCount: runResult.newLeadsCount,
      totalFound: runResult.totalFound,
      duplicatesBlocked: runResult.duplicatesBlocked,
      runId: runResult.runId,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to execute saved search" }, { status: 500 });
  }
}
