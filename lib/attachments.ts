import fs from "fs";
import path from "path";

export const ATTACHMENTS_DIR = path.join(process.cwd(), "data", "attachments");

export function ensureAttachmentsDir(): string {
  if (!fs.existsSync(ATTACHMENTS_DIR)) {
    fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });
  }
  return ATTACHMENTS_DIR;
}

export function resolveAttachment(attachmentId: string): {
  filePath: string;
  filename: string;
  sizeBytes: number;
} | null {
  if (!attachmentId) return null;
  ensureAttachmentsDir();

  const files = fs.readdirSync(ATTACHMENTS_DIR);
  const match = files.find((f) => f.startsWith(`${attachmentId}-`) || f === attachmentId);
  if (!match) return null;

  const filePath = path.join(ATTACHMENTS_DIR, match);
  const stats = fs.statSync(filePath);
  // Extract original filename after `${attachmentId}-`
  const prefix = `${attachmentId}-`;
  const originalFilename = match.startsWith(prefix) ? match.slice(prefix.length) : match;

  return {
    filePath,
    filename: originalFilename,
    sizeBytes: stats.size,
  };
}

export function deleteAttachment(attachmentId: string): boolean {
  if (!attachmentId) return false;
  ensureAttachmentsDir();

  const files = fs.readdirSync(ATTACHMENTS_DIR);
  const match = files.find((f) => f.startsWith(`${attachmentId}-`) || f === attachmentId);
  if (!match) return false;

  const filePath = path.join(ATTACHMENTS_DIR, match);
  try {
    fs.unlinkSync(filePath);
    return true;
  } catch {
    return false;
  }
}
