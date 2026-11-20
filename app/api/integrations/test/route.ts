import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { verifySmtp } from "@/lib/smtp";

export async function POST(req: NextRequest) {
  try {
    await requireAuth(req);
    const body = await req.json().catch(() => ({}));
    const provider = body.provider?.toLowerCase();

    if (!provider) {
      return NextResponse.json({ error: "Provider identifier required" }, { status: 400 });
    }

    if (provider === "smtp" || provider === "gmail" || provider === "email") {
      const start = Date.now();
      const result = await verifySmtp();
      const latencyMs = result.latencyMs || Date.now() - start;

      if (result.ok) {
        return NextResponse.json({
          success: true,
          provider: "smtp",
          latencyMs,
          message: "SMTP connection verified and operational.",
        });
      } else {
        return NextResponse.json(
          {
            success: false,
            provider: "smtp",
            latencyMs,
            error: result.error || "SMTP verification failed",
            category: result.errorCategory,
            guidance: result.guidance,
          },
          { status: 400 }
        );
      }
    }

    // Honest reporting: live automated check not implemented for non-SMTP providers
    return NextResponse.json(
      {
        success: false,
        provider,
        message: `Live check not implemented for ${provider}. Configure API keys in .env.local and check status on startup.`,
      },
      { status: 400 }
    );
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
