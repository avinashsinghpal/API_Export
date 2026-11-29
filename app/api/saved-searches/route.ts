import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { z } from "zod";

const CreateSavedSearchSchema = z.object({
  name: z.string().min(1, "Name is required"),
  input: z.record(z.any()),
  providers: z.array(z.string()).default(["apollo", "overture"]),
  schedule: z.enum(["none", "daily", "weekly"]).default("none"),
});

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    if (!process.env.DATABASE_URL) {
      return NextResponse.json({ savedSearches: [] });
    }

    const savedSearches = await prisma.savedSearch.findMany({
      where: { workspaceId: auth.workspaceId },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({
      savedSearches: savedSearches.map((s) => ({
        ...s,
        input: JSON.parse(s.input),
        providers: JSON.parse(s.providers),
      })),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    const body = await req.json();
    const validated = CreateSavedSearchSchema.parse(body);

    if (!process.env.DATABASE_URL) {
      return NextResponse.json({ error: "Database not configured" }, { status: 500 });
    }

    const created = await prisma.savedSearch.create({
      data: {
        workspaceId: auth.workspaceId,
        name: validated.name,
        input: JSON.stringify(validated.input),
        providers: JSON.stringify(validated.providers),
        schedule: validated.schedule,
      },
    });

    return NextResponse.json({
      success: true,
      savedSearch: {
        ...created,
        input: JSON.parse(created.input),
        providers: JSON.parse(created.providers),
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to create saved search" }, { status: 400 });
  }
}
