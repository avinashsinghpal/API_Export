import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import { resolveAttachment } from "@/lib/attachments";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const attachment = resolveAttachment(id);

  if (!attachment || !fs.existsSync(attachment.filePath)) {
    return NextResponse.json({ error: "Attachment not found" }, { status: 404 });
  }

  const fileBuffer = fs.readFileSync(attachment.filePath);

  return new NextResponse(fileBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${attachment.filename}"`,
      "Content-Length": attachment.sizeBytes.toString(),
    },
  });
}
