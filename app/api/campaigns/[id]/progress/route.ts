import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { campaignRunner } from "@/lib/campaign-runner";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAuth(req);
    const { id } = await params;
    const progress = campaignRunner.getProgress(id);

    if (!progress) {
      return NextResponse.json({ error: "Campaign progress not found" }, { status: 404 });
    }

    return NextResponse.json({ progress });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
