import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { leadsStore } from "@/lib/leads-store";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(req);
    const { id } = await params;

    if (process.env.DATABASE_URL) {
      try {
        const dbCamp = await prisma.campaign.findUnique({ where: { id } });
        if (dbCamp) return NextResponse.json({ campaign: dbCamp });
      } catch {}
    }

    const campaigns = leadsStore.listCampaigns(auth.workspaceId);
    const memCamp = campaigns.find((c) => c.id === id);
    if (!memCamp) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    return NextResponse.json({ campaign: memCamp });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 401 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(req);
    const { id } = await params;
    const body = await req.json();

    const allowedStatuses = ["active", "paused", "cancelled", "completed"];
    if (body.status && !allowedStatuses.includes(body.status)) {
      return NextResponse.json(
        { error: `Invalid status. Must be one of: ${allowedStatuses.join(", ")}` },
        { status: 400 }
      );
    }

    if (process.env.DATABASE_URL && body.status) {
      try {
        await prisma.campaign.update({
          where: { id },
          data: { status: body.status },
        });
      } catch {}
    }

    const campaigns = leadsStore.listCampaigns(auth.workspaceId);
    const memCamp = campaigns.find((c) => c.id === id);
    if (memCamp && body.status) {
      memCamp.status = body.status;
    }

    return NextResponse.json({ success: true, message: `Campaign status updated to ${body.status}` });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
