import type { Prisma } from "@/generated/prisma/client";

/** Anything with an `auditLog` delegate: the root client or a transaction. */
type AuditWriter = { auditLog: { create: (args: { data: Prisma.AuditLogUncheckedCreateInput }) => unknown } };

export interface AuditEntry {
  /** Dotted verb, e.g. "organization.provisioned". */
  action: string;
  entityType: string;
  entityId?: string | null;
  organizationId?: string | null;
  actorUserId?: string | null;
  metadata?: Prisma.InputJsonObject;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/**
 * Appends an audit record. Pass the transaction client when the audited change
 * happens in a transaction, so the record commits (or rolls back) with it.
 * Metadata must never contain secrets or passwords.
 */
export async function recordAudit(writer: AuditWriter, entry: AuditEntry): Promise<void> {
  await writer.auditLog.create({
    data: {
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      organizationId: entry.organizationId ?? null,
      actorUserId: entry.actorUserId ?? null,
      metadata: entry.metadata ?? {},
      ipAddress: entry.ipAddress ?? null,
      userAgent: entry.userAgent ?? null,
    },
  });
}
