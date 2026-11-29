import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { z } from "zod";

const UpdateSavedSearchSchema = z.object({
  name: z.string().min(1).optional(),
  input: z.record(z.any()).optional(),
  providers: z.array(z.string()).optional(),
  schedule: z.enum(["none", "daily", "weekly"]).optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth(req);
    const { id } = await params;
    const body = await req.json();
    const validated = UpdateSavedSearchSchema.parse(body);

    if (!process.env.DATABASE_URL) {
      return NextResponse.json({ error: "Database not configured" }, { status: 500 });
    }

    const updateData: any = {};
    if (validated.name) updateData.name = validated.name;
    if (validated.input) updateData.input = JSON.stringify(validated.input);
    if (validated.providers) updateData.providers = JSON.stringify(validated.providers);
    if (validated.schedule) updateData.schedule = validated.schedule;

    const updated = await prisma.savedSearch.update({
      where: { id },
      data: updateData,
    });

    return NextResponse.json({
      success: true,
      savedSearch: {
        ...updated,
        input: JSON.parse(updated.input),
        providers: JSON.parse(updated.providers),
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireAuth(req);
    const { id } = await params;

    if (!process.env.DATABASE_URL) {
      return NextResponse.json({ error: "Database not configured" }, { status: 500 });
    }

    await prisma.savedSearch.delete({
      where: { id },
    });

    return NextResponse.json({ success: true, message: "Saved search deleted" });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
