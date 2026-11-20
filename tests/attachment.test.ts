import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { POST as uploadAttachment, DELETE as removeAttachment } from "@/app/api/campaigns/attachment/route";
import { GET as getAttachment } from "@/app/api/campaigns/attachment/[id]/route";
import { resolveAttachment, deleteAttachment, ensureAttachmentsDir } from "@/lib/attachments";
import fs from "fs";

describe("Task 2: PDF Attachment Upload & Management", () => {
  let createdAttachmentId: string | null = null;

  beforeEach(() => {
    ensureAttachmentsDir();
  });

  afterEach(() => {
    if (createdAttachmentId) {
      deleteAttachment(createdAttachmentId);
      createdAttachmentId = null;
    }
  });

  it("uploads a valid PDF attachment successfully", async () => {
    const pdfContent = "%PDF-1.4 sample content for export catalog";
    const blob = new Blob([pdfContent], { type: "application/pdf" });
    const formData = new FormData();
    formData.append("file", blob, "catalog-2026.pdf");

    const req = new NextRequest("http://localhost:3000/api/campaigns/attachment", {
      method: "POST",
      body: formData,
    });

    const res = await uploadAttachment(req);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.attachmentId).toBeDefined();
    expect(data.filename).toBe("catalog-2026.pdf");
    createdAttachmentId = data.attachmentId;

    const resolved = resolveAttachment(data.attachmentId);
    expect(resolved).not.toBeNull();
    expect(resolved?.filename).toBe("catalog-2026.pdf");
    expect(fs.existsSync(resolved!.filePath)).toBe(true);
  });

  it("rejects non-PDF files", async () => {
    const textBlob = new Blob(["some plain text"], { type: "text/plain" });
    const formData = new FormData();
    formData.append("file", textBlob, "malicious.exe");

    const req = new NextRequest("http://localhost:3000/api/campaigns/attachment", {
      method: "POST",
      body: formData,
    });

    const res = await uploadAttachment(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("Only PDF documents are supported");
  });

  it("streams the uploaded attachment via GET route", async () => {
    const pdfContent = "%PDF-1.4 catalog test stream";
    const blob = new Blob([pdfContent], { type: "application/pdf" });
    const formData = new FormData();
    formData.append("file", blob, "presentation.pdf");

    const uploadReq = new NextRequest("http://localhost:3000/api/campaigns/attachment", {
      method: "POST",
      body: formData,
    });

    const uploadRes = await uploadAttachment(uploadReq);
    const { attachmentId } = await uploadRes.json();
    createdAttachmentId = attachmentId;

    const getReq = new NextRequest(`http://localhost:3000/api/campaigns/attachment/${attachmentId}`);
    const getRes = await getAttachment(getReq, { params: Promise.resolve({ id: attachmentId }) });

    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("Content-Type")).toBe("application/pdf");
    const content = await getRes.text();
    expect(content).toContain("%PDF-1.4");
  });

  it("deletes the attachment via DELETE route", async () => {
    const pdfContent = "%PDF-1.4 test delete";
    const blob = new Blob([pdfContent], { type: "application/pdf" });
    const formData = new FormData();
    formData.append("file", blob, "to-delete.pdf");

    const uploadReq = new NextRequest("http://localhost:3000/api/campaigns/attachment", {
      method: "POST",
      body: formData,
    });

    const uploadRes = await uploadAttachment(uploadReq);
    const { attachmentId } = await uploadRes.json();

    const deleteReq = new NextRequest(
      `http://localhost:3000/api/campaigns/attachment?attachmentId=${attachmentId}`,
      { method: "DELETE" }
    );
    const deleteRes = await removeAttachment(deleteReq);
    expect(deleteRes.status).toBe(200);

    const resolved = resolveAttachment(attachmentId);
    expect(resolved).toBeNull();
  });
});
