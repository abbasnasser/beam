import type { PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import type { RequestMeta } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import { assertTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { newStorageKey, readFileBytes, saveFile } from "@/lib/storage/local-storage";
import { tenantDb, type TenantContext } from "@/lib/tenancy";
import { parseOrThrow } from "@/lib/validation";

import { uploadDocumentSchema } from "./schemas";

/**
 * Employee documents and profile photos. Files are checked by their content
 * (magic bytes), not by the browser-supplied type, and stored under random names.
 */

const MB = 1024 * 1024;

type Kind = "PHOTO" | "DOCUMENT";

const LIMITS: Record<Kind, { maxBytes: number; types: readonly string[] }> = {
  PHOTO: { maxBytes: 5 * MB, types: ["image/jpeg", "image/png", "image/webp"] },
  DOCUMENT: { maxBytes: 10 * MB, types: ["application/pdf", "image/jpeg", "image/png", "image/webp"] },
};

const EXTENSION: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** Returns the MIME type the bytes actually are, or null if unrecognized. */
export function sniffType(bytes: Buffer): string | null {
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString("latin1") === "%PDF") return "application/pdf";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return "image/png";
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("latin1") === "RIFF" &&
    bytes.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return "image/webp";
  return null;
}

async function activeEmployee(db: PrismaClient, ctx: TenantContext, employeeId: string) {
  const scoped = tenantDb(db, ctx);
  const employee = await scoped.employee.findFirst({
    where: { id: employeeId },
    select: { id: true, archivedAt: true },
  });
  if (!employee) throw new AppError("NOT_FOUND", "Employee not found.");
  if (employee.archivedAt) throw new AppError("CONFLICT", "Archived employees cannot be changed.");
  return employee;
}

export async function listEmployeeDocuments(db: PrismaClient, ctx: TenantContext, employeeId: string) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW);
  return tenantDb(db, ctx).employeeDocument.findMany({
    where: { employeeId, archivedAt: null },
    orderBy: [{ kind: "asc" }, { createdAt: "desc" }],
    select: {
      id: true,
      kind: true,
      title: true,
      originalFileName: true,
      mimeType: true,
      sizeBytes: true,
      createdAt: true,
    },
  });
}

/** Current profile photo for an employee, if any. Tenant-scoped. */
export async function getCurrentPhoto(db: PrismaClient, ctx: TenantContext, employeeId: string) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW);
  return tenantDb(db, ctx).employeeDocument.findFirst({
    where: { employeeId, kind: "PHOTO", archivedAt: null },
    select: { id: true },
  });
}

export async function uploadEmployeeDocument(
  db: PrismaClient,
  ctx: TenantContext,
  employeeId: string,
  rawInput: { kind: unknown; title: unknown; file: unknown },
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_UPDATE);
  const input = parseOrThrow(uploadDocumentSchema, rawInput);
  const kind = input.kind as Kind;
  const file = input.file;
  const limits = LIMITS[kind];

  if (file.size === 0) throw new AppError("VALIDATION_ERROR", "Choose a file to upload.");
  if (file.size > limits.maxBytes) {
    throw new AppError("VALIDATION_ERROR", `This file is larger than ${limits.maxBytes / MB} MB.`);
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const detected = sniffType(bytes);
  if (!detected || !limits.types.includes(detected)) {
    throw new AppError(
      "VALIDATION_ERROR",
      kind === "PHOTO"
        ? "Photos must be a JPEG, PNG or WebP image."
        : "Upload a PDF or an image (JPEG, PNG or WebP).",
    );
  }

  // Check the employee before writing any file, so a rejected request leaves nothing on disk.
  await activeEmployee(db, ctx, employeeId);

  const storageKey = newStorageKey(EXTENSION[detected] ?? "bin");
  await saveFile(storageKey, bytes);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    // One current photo at a time: the previous one is archived, not deleted.
    if (kind === "PHOTO") {
      await scoped.employeeDocument.updateMany({
        where: { employeeId, kind: "PHOTO", archivedAt: null },
        data: { archivedAt: new Date() },
      });
    }
    const created = await scoped.employeeDocument.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId,
        kind,
        title: input.title,
        originalFileName: file.name.slice(0, 200),
        mimeType: detected,
        sizeBytes: bytes.length,
        storageKey,
        uploadedById: ctx.userId,
      },
      select: { id: true, kind: true },
    });
    await recordAudit(scoped, {
      action: kind === "PHOTO" ? "employee.photo_uploaded" : "employee.document_uploaded",
      entityType: "employee",
      entityId: employeeId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { documentId: created.id, mimeType: detected, sizeBytes: bytes.length },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return created;
  });
}

export async function archiveEmployeeDocument(
  db: PrismaClient,
  ctx: TenantContext,
  documentId: string,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_UPDATE);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const document = await scoped.employeeDocument.findFirst({
      where: { id: documentId, archivedAt: null },
      select: { id: true, employeeId: true },
    });
    if (!document) throw new AppError("NOT_FOUND", "Document not found.");
    await scoped.employeeDocument.update({ where: { id: documentId }, data: { archivedAt: new Date() } });
    await recordAudit(scoped, {
      action: "employee.document_archived",
      entityType: "employee",
      entityId: document.employeeId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { documentId },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
  });
}

/** Returns the metadata and bytes of one active document. Requires employees:view. */
export async function readEmployeeDocument(db: PrismaClient, ctx: TenantContext, documentId: string) {
  assertTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW);
  const document = await tenantDb(db, ctx).employeeDocument.findFirst({
    where: { id: documentId, archivedAt: null },
    select: { id: true, kind: true, mimeType: true, originalFileName: true, storageKey: true },
  });
  if (!document) throw new AppError("NOT_FOUND", "Document not found.");
  return { ...document, bytes: await readFileBytes(document.storageKey) };
}
