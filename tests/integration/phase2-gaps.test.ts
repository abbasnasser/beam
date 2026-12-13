/**
 * Phase 2 gap closure (service layer, real PostgreSQL): employee documents and
 * photos, account invitations, and the read-only staff portal.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db/create-client";
import { AppError } from "@/lib/errors/app-error";
import {
  readEmployeeDocument,
  sniffType,
  uploadEmployeeDocument,
  listEmployeeDocuments,
} from "@/modules/documents/service";
import {
  acceptEmployeeInvitation,
  createEmployeeInvitation,
  hashToken,
  inspectInvitation,
  setInvitationPassword,
} from "@/modules/invitations/service";
import { getOwnEmployeeRecord } from "@/modules/portal/service";
import { createEmployee, linkEmployeeAccount } from "@/modules/workforce/service";
import { resolveTenantContext, type TenantContext } from "@/lib/tenancy";
import { provisionOrganization } from "@/server/services/provision-organization";

import {
  addMember,
  createSuperAdmin,
  createUser,
  principal,
  randomPassword,
  uniqueSuffix,
} from "../support/fixtures";

let db: PrismaClient;
beforeAll(() => {
  db = createPrismaClient({ connectionString: process.env.DATABASE_URL! });
});
afterAll(async () => {
  await db.$disconnect();
});

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((error) => error instanceof AppError && error.code === code);
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const PDF = Buffer.from("%PDF-1.4\n%test\n");
const file = (name: string, bytes: Buffer, type: string) => new File([new Uint8Array(bytes)], name, { type });

async function setupOrg() {
  const superAdmin = await createSuperAdmin(db);
  const suffix = uniqueSuffix();
  const provisioned = await provisionOrganization(
    await principal(db, superAdmin.id),
    {
      name: `Clinic ${suffix}`,
      admin: { name: `Admin ${suffix}`, email: `admin-${suffix}@example.test`, password: randomPassword() },
    },
    { db },
  );
  const adminCtx = await resolveTenantContext(
    db,
    await principal(db, provisioned.adminUserId),
    provisioned.slug,
  );
  return { organizationId: provisioned.organizationId, slug: provisioned.slug, adminCtx, suffix };
}

async function newEmployee(ctx: TenantContext, email?: string) {
  return createEmployee(db, ctx, {
    firstName: "Layla",
    lastName: "Haddad",
    dateOfBirth: "1990-05-01",
    phone: "+961 70 123456",
    email: email ?? `emp-${uniqueSuffix()}@example.test`,
    hireDate: "2020-01-01",
    employmentType: "FULL_TIME",
  });
}

describe("Employee documents", () => {
  it("detects the real file type from its bytes, not the browser-supplied type", () => {
    expect(sniffType(PNG)).toBe("image/png");
    expect(sniffType(JPEG)).toBe("image/jpeg");
    expect(sniffType(PDF)).toBe("application/pdf");
    expect(sniffType(Buffer.from("<script>alert(1)</script>"))).toBeNull();
  });

  it("rejects a script renamed to .png and an oversized photo", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await newEmployee(adminCtx);
    await expectAppError(
      uploadEmployeeDocument(db, adminCtx, employee.id, {
        kind: "PHOTO",
        title: "Photo",
        file: file("pretend.png", Buffer.from("<script>x</script>"), "image/png"),
      }),
      "VALIDATION_ERROR",
    );
    await expectAppError(
      uploadEmployeeDocument(db, adminCtx, employee.id, {
        kind: "PHOTO",
        title: "Photo",
        file: file("big.jpg", Buffer.concat([JPEG, Buffer.alloc(6 * 1024 * 1024)]), "image/jpeg"),
      }),
      "VALIDATION_ERROR",
    );
    // Nothing was stored for the rejected uploads.
    expect(await listEmployeeDocuments(db, adminCtx, employee.id)).toHaveLength(0);
  });

  it("uploads a document, keeps only one current photo, and reads the bytes back", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await newEmployee(adminCtx);

    await uploadEmployeeDocument(db, adminCtx, employee.id, {
      kind: "PHOTO",
      title: "First photo",
      file: file("a.jpg", JPEG, "image/jpeg"),
    });
    const second = await uploadEmployeeDocument(db, adminCtx, employee.id, {
      kind: "PHOTO",
      title: "Second photo",
      file: file("b.png", PNG, "image/png"),
    });
    await uploadEmployeeDocument(db, adminCtx, employee.id, {
      kind: "DOCUMENT",
      title: "Nursing licence",
      file: file("licence.pdf", PDF, "application/pdf"),
    });

    const list = await listEmployeeDocuments(db, adminCtx, employee.id);
    expect(list.filter((d) => d.kind === "PHOTO")).toHaveLength(1);
    expect(list.find((d) => d.kind === "PHOTO")?.id).toBe(second.id);
    const read = await readEmployeeDocument(db, adminCtx, second.id);
    expect(read.mimeType).toBe("image/png");
    expect(read.bytes.equals(PNG)).toBe(true);
  });

  it("another organization cannot list or read a document", async () => {
    const first = await setupOrg();
    const second = await setupOrg();
    const employee = await newEmployee(first.adminCtx);
    const doc = await uploadEmployeeDocument(db, first.adminCtx, employee.id, {
      kind: "DOCUMENT",
      title: "Contract",
      file: file("c.pdf", PDF, "application/pdf"),
    });
    expect(await listEmployeeDocuments(db, second.adminCtx, employee.id)).toHaveLength(0);
    await expectAppError(readEmployeeDocument(db, second.adminCtx, doc.id), "NOT_FOUND");
  });
});

describe("Account invitations", () => {
  it("creates the account with no password when the email has none, then the employee sets it", async () => {
    const { adminCtx, suffix } = await setupOrg();
    const employee = await newEmployee(adminCtx);
    const email = `new-${suffix}@example.test`;
    const { token } = await createEmployeeInvitation(db, adminCtx, employee.id, { email });

    const created = await db.user.findUniqueOrThrow({ where: { email } });
    const account = await db.account.findFirstOrThrow({
      where: { userId: created.id, providerId: "credential" },
    });
    expect(account.password).toBeNull();

    const before = await inspectInvitation(db, token);
    expect(before).toMatchObject({ state: "valid", needsPassword: true });

    await expectAppError(setInvitationPassword(db, token, { password: "short" }), "VALIDATION_ERROR");
    await setInvitationPassword(db, token, { password: "a-long-test-password-1" });
    expect(await inspectInvitation(db, token)).toMatchObject({ state: "valid", needsPassword: false });
    // A password can only be set once through the link.
    await expectAppError(
      setInvitationPassword(db, token, { password: "another-long-password-2" }),
      "CONFLICT",
    );

    await acceptEmployeeInvitation(db, created.id, token);
    const linked = await db.employee.findUniqueOrThrow({ where: { id: employee.id } });
    expect(linked.membershipId).not.toBeNull();
  });

  it("an existing account keeps its password, and the link cannot reset it", async () => {
    const { adminCtx, suffix } = await setupOrg();
    const employee = await newEmployee(adminCtx);
    const existing = await createUser(db, { name: `Has ${suffix}`, email: `has-${suffix}@example.test` });
    const { token } = await createEmployeeInvitation(db, adminCtx, employee.id, { email: existing.email });
    expect(await inspectInvitation(db, token)).toMatchObject({ state: "valid", needsPassword: false });
    await expectAppError(
      setInvitationPassword(db, token, { password: "a-long-test-password-3" }),
      "CONFLICT",
    );
  });

  it("links the account when the invited user signs in, and only once", async () => {
    const { organizationId, adminCtx, suffix } = await setupOrg();
    const employee = await newEmployee(adminCtx);
    const invitee = await createUser(db, {
      name: `Invitee ${suffix}`,
      email: `invitee-${suffix}@example.test`,
    });

    const { token } = await createEmployeeInvitation(db, adminCtx, employee.id, { email: invitee.email });
    // A stored token is a hash only.
    const stored = await db.employeeInvitation.findFirstOrThrow({
      where: { employeeId: employee.id, acceptedAt: null },
    });
    expect(stored.tokenHash).toBe(hashToken(token));
    expect(stored.tokenHash).not.toBe(token);

    // Someone signed in with a different email cannot use it.
    const stranger = await createUser(db, { name: `Other ${suffix}`, email: `other-${suffix}@example.test` });
    await expectAppError(acceptEmployeeInvitation(db, stranger.id, token), "FORBIDDEN");

    const result = await acceptEmployeeInvitation(db, invitee.id, token);
    expect(result.organizationSlug).toBe(
      (await db.organization.findUniqueOrThrow({ where: { id: organizationId } })).slug,
    );
    const linked = await db.employee.findUniqueOrThrow({ where: { id: employee.id } });
    expect(linked.membershipId).not.toBeNull();
    expect(linked.portalAccessEnabled).toBe(true);
    const role = await db.userRole.findFirst({ where: { membershipId: linked.membershipId! } });
    expect(role).not.toBeNull();

    // A used invitation cannot be replayed.
    await expectAppError(acceptEmployeeInvitation(db, invitee.id, token), "CONFLICT");
  });

  it("an expired invitation is rejected", async () => {
    const { adminCtx, suffix } = await setupOrg();
    const employee = await newEmployee(adminCtx);
    const invitee = await createUser(db, { name: `Late ${suffix}`, email: `late-${suffix}@example.test` });
    const { token } = await createEmployeeInvitation(db, adminCtx, employee.id, { email: invitee.email });
    await db.employeeInvitation.updateMany({
      where: { tokenHash: hashToken(token) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expectAppError(acceptEmployeeInvitation(db, invitee.id, token), "CONFLICT");
  });

  it("refuses to invite someone for an employee who already has an account", async () => {
    const { adminCtx, suffix } = await setupOrg();
    const employee = await newEmployee(adminCtx);
    const user = await createUser(db, { name: `Linked ${suffix}`, email: `linked-${suffix}@example.test` });
    const membership = await addMember(db, adminCtx.organizationId, user.id, "STAFF");
    await linkEmployeeAccount(db, adminCtx, employee.id, { userId: user.id });
    expect(membership.id).toBeDefined();
    await expectAppError(
      createEmployeeInvitation(db, adminCtx, employee.id, { email: user.email }),
      "CONFLICT",
    );
  });
});

describe("Staff portal (read-only)", () => {
  it("shows a staff member only their own linked record", async () => {
    const { organizationId, slug, adminCtx, suffix } = await setupOrg();
    const mine = await newEmployee(adminCtx);
    const other = await newEmployee(adminCtx);
    const user = await createUser(db, { name: `Staff ${suffix}`, email: `staff-${suffix}@example.test` });
    await addMember(db, organizationId, user.id, "STAFF");
    const staffCtx = await resolveTenantContext(db, await principal(db, user.id), slug);
    await linkEmployeeAccount(db, adminCtx, mine.id, { userId: user.id });

    const record = await getOwnEmployeeRecord(db, staffCtx);
    expect(record?.employee.id).toBe(mine.id);
    expect(record?.employee.id).not.toBe(other.id);
    // Without compensation access, no salary is returned.
    expect(record?.salary).toBeNull();
  });

  it("returns nothing for a staff member with no linked record", async () => {
    const { organizationId, slug, suffix } = await setupOrg();
    const user = await createUser(db, {
      name: `Unlinked ${suffix}`,
      email: `unlinked-${suffix}@example.test`,
    });
    await addMember(db, organizationId, user.id, "STAFF");
    const ctx = await resolveTenantContext(db, await principal(db, user.id), slug);
    expect(await getOwnEmployeeRecord(db, ctx)).toBeNull();
  });
});
