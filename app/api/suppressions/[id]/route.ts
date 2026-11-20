import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { leadsStore } from "@/lib/leads-store";
import { prisma } from "@/lib/db";

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth(req);
    const { id } = await params;

    const removedFromStore = leadsStore.removeSuppression(auth.workspaceId, id);

    let removedFromDb = false;
    if (process.env.DATABASE_URL) {
      try {
        await prisma.suppression.deleteMany({
          where: {
            OR: [
              { id },
              { emailOrDomain: id.toLowerCase() },
            ],
          },
        });
        removedFromDb = true;
      } catch {}
    }

    if (!removedFromStore && !removedFromDb) {
      return NextResponse.json({ error: "Suppression entry not found" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: "Suppression entry removed.",
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
