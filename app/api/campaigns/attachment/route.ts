import { NextRequest, NextResponse } from "next/server";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { ensureAttachmentsDir, deleteAttachment } from "@/lib/attachments";
import { logger } from "@/lib/logger";

const MAX_SIZE_BYTES = 10 * 1024 * 1024; // 10MB

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ error: "No file provided in form data" }, { status: 400 });
    }

    // Validate mime type and extension
    const isPdfType = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!isPdfType) {
      return NextResponse.json(
        { error: "Only PDF documents are supported for campaign attachments" },
        { status: 400 }
      );
    }

    if (file.size > MAX_SIZE_BYTES) {
      return NextResponse.json(
        { error: `File size exceeds the 10MB limit (uploaded: ${(file.size / (1024 * 1024)).toFixed(1)}MB)` },
        { status: 400 }
      );
    }

    const dir = ensureAttachmentsDir();
    const attachmentId = `att-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    const sanitizedName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const targetFilename = `${attachmentId}-${sanitizedName}`;
    const targetPath = path.join(dir, targetFilename);

    const buffer = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(targetPath, buffer);

    const sizeMB = parseFloat((file.size / (1024 * 1024)).toFixed(2));

    logger.info({ attachmentId, filename: sanitizedName, sizeBytes: file.size }, "Campaign attachment uploaded");

    return NextResponse.json({
      success: true,
      attachmentId,
      filename: sanitizedName,
      sizeBytes: file.size,
      sizeMB,
    });
  } catch (err: any) {
    logger.error({ error: err.message }, "Attachment upload failed");
    return NextResponse.json({ error: err.message || "Failed to upload attachment" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const url = new URL(req.url);
  const attachmentId = url.searchParams.get("attachmentId");

  if (!attachmentId) {
    return NextResponse.json({ error: "attachmentId query parameter is required" }, { status: 400 });
  }

  const success = deleteAttachment(attachmentId);
  if (!success) {
    return NextResponse.json({ error: "Attachment not found or could not be deleted" }, { status: 404 });
  }

  return NextResponse.json({
    success: true,
    message: "Attachment deleted successfully",
  });
}
