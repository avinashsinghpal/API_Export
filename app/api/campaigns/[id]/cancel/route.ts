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
    const ok = await campaignRunner.cancel(id);

    return NextResponse.json({
      success: ok,
      status: "cancelled",
      message: ok ? "Campaign cancelled." : "Campaign not found in runner.",
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
