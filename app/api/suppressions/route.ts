import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { leadsStore } from "@/lib/leads-store";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);

    if (process.env.DATABASE_URL) {
      try {
        const dbSuppressions = await prisma.suppression.findMany({
          orderBy: { createdAt: "desc" },
        });
        return NextResponse.json({ suppressions: dbSuppressions });
      } catch (err: any) {
        logger.warn({ error: err.message }, "Prisma suppression query failed, fallback to leadsStore");
      }
    }

    const suppressions = leadsStore.listSuppressions(auth.workspaceId);
    return NextResponse.json({
      suppressions: suppressions.map((s) => ({
        id: s.id,
        emailOrDomain: s.emailLower,
        reason: s.reason,
        createdAt: s.createdAt,
      })),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 401 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    const body = await req.json();

    const rawInput = body.input || body.emailOrDomain || body.email;
    const reason = body.reason || "manual";

    if (!rawInput || typeof rawInput !== "string") {
      return NextResponse.json(
        { error: "Provide an email, domain, or multi-line text list of addresses to suppress." },
        { status: 400 }
      );
    }

    // Split by newlines, commas, or semicolons
    const tokens = rawInput
      .split(/[\r\n,;]+/)
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length > 0 && !t.startsWith("#"));

    if (tokens.length === 0) {
      return NextResponse.json({ error: "No valid entries detected in input." }, { status: 400 });
    }

    const added: any[] = [];

    for (const token of tokens) {
      const supp = leadsStore.addSuppression(auth.workspaceId, token, reason as any);
      added.push(supp);

      if (process.env.DATABASE_URL) {
        try {
          await prisma.suppression.upsert({
            where: { emailOrDomain: token },
            create: { emailOrDomain: token, reason },
            update: { reason },
          });
        } catch {}
      }
    }

    return NextResponse.json({
      success: true,
      addedCount: added.length,
      suppressions: added,
      message: `Successfully added ${added.length} entry/entries to suppression list.`,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to add suppression" }, { status: 400 });
  }
}
