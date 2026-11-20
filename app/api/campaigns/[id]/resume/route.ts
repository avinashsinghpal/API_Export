import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { campaignRunner } from "@/lib/campaign-runner";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAuth(req);
    const { id } = await params;
    const ok = await campaignRunner.resume(id);

    return NextResponse.json({
      success: ok,
      status: ok ? "running" : "unknown",
      message: ok ? "Campaign resumed." : "Campaign could not be resumed (either not paused or not found).",
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
