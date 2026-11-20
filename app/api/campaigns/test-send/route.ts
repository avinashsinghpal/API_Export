import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { TestEmailSchema } from "@/lib/validations";
import { leadsStore } from "@/lib/leads-store";
import { buildMailOptions, sendEmail } from "@/lib/gmail";
import { resolveAttachment } from "@/lib/attachments";
import { EmailNotConfiguredError, getSmtpStatus } from "@/lib/smtp";

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    const body = await req.json();
    const input = TestEmailSchema.parse(body);
    const settings = leadsStore.getSettings();

    const smtpStatus = getSmtpStatus();
    if (!smtpStatus.configured && !smtpStatus.dryRun) {
      return NextResponse.json(
        {
          error:
            "Email is not configured. Add SMTP_USER and SMTP_PASS (Gmail app password) to .env.local.",
        },
        { status: 400 }
      );
    }

    const targetRecipient = input.recipientEmail || settings.senderEmail || smtpStatus.user;
    if (!targetRecipient || !targetRecipient.includes("@")) {
      return NextResponse.json(
        {
          error:
            "No recipient defined for test email. Please configure your sender email in Settings or provide an email address.",
        },
        { status: 400 }
      );
    }

    const attachment = input.attachmentId ? resolveAttachment(input.attachmentId) : null;

    const mailOptions = buildMailOptions({
      toEmail: targetRecipient,
      toName: "Exporter Reviewer",
      companyName: "Sample Retail Showroom LLC",
      product: "Singing Bowls",
      country: "United States",
      state: undefined,
      subjectTemplate: input.subject,
      bodyTemplate: input.bodyTemplate,
      attachmentPath: attachment?.filePath,
      attachmentFilename: attachment?.filename || input.attachmentName,
      workspaceId: auth.workspaceId,
      senderName: settings.senderName,
      senderEmail: settings.senderEmail,
      senderAddress: settings.senderAddress,
    });

    const dispatchResult = await sendEmail(mailOptions);

    if (dispatchResult.simulated) {
      return NextResponse.json({
        success: true,
        simulated: true,
        messageId: dispatchResult.messageId,
        message: `SIMULATED - no email was sent to ${targetRecipient} (EMAIL_DRY_RUN=true).`,
      });
    }

    return NextResponse.json({
      success: true,
      messageId: dispatchResult.messageId,
      message: `Test email dispatched to ${targetRecipient}.`,
    });
  } catch (err: any) {
    if (err instanceof EmailNotConfiguredError || err.name === "EmailNotConfiguredError") {
      return NextResponse.json(
        {
          error:
            "Email is not configured. Add SMTP_USER and SMTP_PASS (Gmail app password) to .env.local.",
        },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: err.message || "Failed to send test email" }, { status: 400 });
  }
}
