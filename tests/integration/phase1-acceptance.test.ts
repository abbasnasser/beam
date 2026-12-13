/**
 * Phase 1 acceptance tests (service layer, real PostgreSQL).
 * HTTP-level checks of the same rules live in tests/e2e.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadAuthenticatedUser } from "@/lib/auth/principal";
import { createPrismaClient } from "@/lib/db/create-client";
import { AppError } from "@/lib/errors/app-error";
import { ORGANIZATION_PERMISSIONS, SYSTEM_ROLES } from "@/lib/permissions/catalog";
import { resolveTenantContext, tenantDb } from "@/lib/tenancy";
import { listMembers } from "@/modules/identity/service";
import {
  getOrganizationSettings,
  listOrganizations,
  updateOrganizationSettings,
} from "@/modules/organizations/service";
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

async function provision(actorId: string, overrides: Record<string, unknown> = {}) {
  const suffix = uniqueSuffix();
  const actor = await principal(db, actorId);
  return provisionOrganization(
    actor,
    {
      name: `Clinic ${suffix}`,
      admin: { name: `Admin ${suffix}`, email: `admin-${suffix}@example.test`, password: randomPassword() },
      ...overrides,
    },
    { db },
  );
}

describe("Super Admin provisions an organization", () => {
  it("creates the organization, admin, membership, ORG_ADMIN role, settings and audit record", async () => {
    const superAdmin = await createSuperAdmin(db);
    const result = await provision(superAdmin.id, { timezone: "Asia/Beirut" });

    const organization = await db.organization.findUniqueOrThrow({
      where: { id: result.organizationId },
      include: { settings: true, memberships: { include: { userRoles: { include: { role: true } } } } },
    });
    expect(organization.slug).toBe(result.slug);
    expect(organization.status).toBe("ACTIVE");
    expect(organization.settings?.timezone).toBe("Asia/Beirut");
    expect(organization.memberships).toHaveLength(1);
    expect(organization.memberships[0]!.userId).toBe(result.adminUserId);
    expect(organization.memberships[0]!.status).toBe("ACTIVE");
    expect(organization.memberships[0]!.userRoles.map((assignment) => assignment.role.key)).toEqual([
      SYSTEM_ROLES.ORG_ADMIN,
    ]);

    const credential = await db.account.findFirstOrThrow({
      where: { userId: result.adminUserId, providerId: "credential" },
    });
    expect(credential.password).toBeTruthy();
    expect(credential.password).not.toContain("aA1!"); // stored as a hash, never plain text

    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: "organization.provisioned", entityId: result.organizationId },
    });
    expect(audit.actorUserId).toBe(superAdmin.id);
    expect(audit.organizationId).toBe(result.organizationId);
    expect(JSON.stringify(audit.metadata)).not.toMatch(/password/i);
  });

  it("generates unique slugs and rejects a taken or reserved slug", async () => {
    const superAdmin = await createSuperAdmin(db);
    const suffix = uniqueSuffix();
    const first = await provision(superAdmin.id, { name: `Grand Hotel ${suffix}` });
    const second = await provision(superAdmin.id, { name: `Grand Hotel ${suffix}` });
    expect(first.slug).toBe(`grand-hotel-${suffix}`);
    expect(second.slug).toBe(`grand-hotel-${suffix}-2`);

    await expectAppError(provision(superAdmin.id, { slug: first.slug }), "CONFLICT");
    await expectAppError(provision(superAdmin.id, { slug: "platform" }), "VALIDATION_ERROR");
  });

  it("links an existing account instead of creating a duplicate", async () => {
    const superAdmin = await createSuperAdmin(db);
    const existing = await createUser(db);
    const result = await provision(superAdmin.id, {
      admin: { name: "Existing", email: existing.email },
    });
    expect(result.adminAccountExisted).toBe(true);
    expect(result.adminUserId).toBe(existing.id);
  });

  it("is refused for users without the platform permission", async () => {
    const superAdmin = await createSuperAdmin(db);
    const { adminUserId } = await provision(superAdmin.id);
    // An Organization Admin is not a platform operator.
    await expectAppError(provision(adminUserId), "FORBIDDEN");
    await expectAppError(listOrganizations(db, await principal(db, adminUserId)), "FORBIDDEN");
  });
});

describe("Organization Admin access", () => {
  it("the first user is ORG_ADMIN with every organization permission and can use their workspace", async () => {
    const superAdmin = await createSuperAdmin(db);
    const { slug, adminUserId, organizationId } = await provision(superAdmin.id);
    const ctx = await resolveTenantContext(db, await principal(db, adminUserId), slug);

    expect(ctx.organizationId).toBe(organizationId);
    expect(ctx.roles).toEqual([SYSTEM_ROLES.ORG_ADMIN]);
    expect([...ctx.permissions].sort()).toEqual(Object.values(ORGANIZATION_PERMISSIONS).sort());

    const members = await listMembers(db, ctx);
    expect(members.map((member) => member.user.id)).toEqual([adminUserId]);

    const updated = await updateOrganizationSettings(db, ctx, {
      timezone: "Europe/London",
      locale: "en-GB",
      currency: "gbp",
      weekStartsOn: 1,
    });
    expect(updated.currency).toBe("GBP");
    expect((await getOrganizationSettings(db, ctx)).timezone).toBe("Europe/London");
  });

  it("gets no platform permissions from being an organization admin", async () => {
    const superAdmin = await createSuperAdmin(db);
    const { adminUserId } = await provision(superAdmin.id);
    const admin = await principal(db, adminUserId);
    expect(admin.platformPermissions.size).toBe(0);
  });
});

describe("Tenant isolation", () => {
  it("an Organization Admin cannot resolve or read another organization", async () => {
    const superAdmin = await createSuperAdmin(db);
    const orgA = await provision(superAdmin.id);
    const orgB = await provision(superAdmin.id);
    const adminA = await principal(db, orgA.adminUserId);

    await expectAppError(resolveTenantContext(db, adminA, orgB.slug), "NOT_FOUND");

    // Even a query that names organization B explicitly stays inside A.
    const ctxA = await resolveTenantContext(db, adminA, orgA.slug);
    const leaked = await tenantDb(db, ctxA).organizationMembership.findMany({
      where: { organizationId: orgB.organizationId },
    });
    expect(leaked).toHaveLength(0);
    const settings = await tenantDb(db, ctxA).organizationSettings.findMany();
    expect(settings.map((row) => row.organizationId)).toEqual([orgA.organizationId]);
  });

  it("forces the caller's organization onto tenant-scoped writes", async () => {
    const superAdmin = await createSuperAdmin(db);
    const orgA = await provision(superAdmin.id);
    const orgB = await provision(superAdmin.id);
    const ctxA = await resolveTenantContext(db, await principal(db, orgA.adminUserId), orgA.slug);

    const row = await tenantDb(db, ctxA).auditLog.create({
      data: { action: "test.write", entityType: "test", organizationId: orgB.organizationId },
    });
    expect(row.organizationId).toBe(orgA.organizationId);
  });

  it("a Super Admin without a membership gets no workspace access", async () => {
    const superAdmin = await createSuperAdmin(db);
    const org = await provision(superAdmin.id);
    await expectAppError(resolveTenantContext(db, await principal(db, superAdmin.id), org.slug), "NOT_FOUND");
  });
});

describe("Staff without permissions", () => {
  it("can open the workspace but no administrative function", async () => {
    const superAdmin = await createSuperAdmin(db);
    const org = await provision(superAdmin.id);
    const staff = await createUser(db);
    await addMember(db, org.organizationId, staff.id, SYSTEM_ROLES.STAFF);

    const ctx = await resolveTenantContext(db, await principal(db, staff.id), org.slug);
    expect([...ctx.permissions]).toEqual([ORGANIZATION_PERMISSIONS.WORKSPACE_ACCESS]);

    await expectAppError(listMembers(db, ctx), "FORBIDDEN");
    await expectAppError(getOrganizationSettings(db, ctx), "FORBIDDEN");
    await expectAppError(
      updateOrganizationSettings(db, ctx, {
        timezone: "UTC",
        locale: "en",
        currency: "USD",
        weekStartsOn: 1,
      }),
      "FORBIDDEN",
    );
    await expectAppError(provision(staff.id), "FORBIDDEN");
  });

  it("cannot gain permissions by forging a TenantContext for another organization's data", async () => {
    const superAdmin = await createSuperAdmin(db);
    const orgA = await provision(superAdmin.id);
    const orgB = await provision(superAdmin.id);
    const staff = await createUser(db);
    await addMember(db, orgA.organizationId, staff.id, SYSTEM_ROLES.STAFF);
    const ctx = await resolveTenantContext(db, await principal(db, staff.id), orgA.slug);

    // Granting permissions client-side changes nothing about which rows are reachable.
    const forged = { ...ctx, permissions: new Set(Object.values(ORGANIZATION_PERMISSIONS)) };
    const members = await listMembers(db, forged);
    expect(members.every((member) => member.user.id !== orgB.adminUserId)).toBe(true);
  });
});

describe("Invalid membership is rejected", () => {
  it("rejects suspended memberships, suspended organizations and inactive accounts", async () => {
    const superAdmin = await createSuperAdmin(db);
    const org = await provision(superAdmin.id);

    const suspendedMember = await createUser(db);
    await addMember(db, org.organizationId, suspendedMember.id, SYSTEM_ROLES.STAFF, "SUSPENDED");
    await expectAppError(
      resolveTenantContext(db, await principal(db, suspendedMember.id), org.slug),
      "NOT_FOUND",
    );

    const invited = await createUser(db);
    await addMember(db, org.organizationId, invited.id, SYSTEM_ROLES.STAFF, "INVITED");
    await expectAppError(resolveTenantContext(db, await principal(db, invited.id), org.slug), "NOT_FOUND");

    const admin = await principal(db, org.adminUserId);
    await db.organization.update({ where: { id: org.organizationId }, data: { status: "SUSPENDED" } });
    await expectAppError(resolveTenantContext(db, admin, org.slug), "NOT_FOUND");
    await db.organization.update({ where: { id: org.organizationId }, data: { status: "ACTIVE" } });

    await db.user.update({ where: { id: org.adminUserId }, data: { status: "SUSPENDED" } });
    expect(await loadAuthenticatedUser(db, org.adminUserId, "s")).toBeNull();
  });

  it("rejects malformed and unknown slugs with the same error", async () => {
    const superAdmin = await createSuperAdmin(db);
    const org = await provision(superAdmin.id);
    const admin = await principal(db, org.adminUserId);
    await expectAppError(resolveTenantContext(db, admin, "../etc"), "NOT_FOUND");
    await expectAppError(resolveTenantContext(db, admin, `missing-${uniqueSuffix()}`), "NOT_FOUND");
  });
});

describe("Provisioning is atomic", () => {
  it("leaves nothing behind when a late step fails", async () => {
    const superAdmin = await createSuperAdmin(db);
    const actor = await principal(db, superAdmin.id);
    const suffix = uniqueSuffix();
    const slug = `atomic-${suffix}`;
    const email = `atomic-${suffix}@example.test`;

    // Same client, but the audit insert (the last step) fails inside the transaction.
    const failingDb = new Proxy(db, {
      get(target, property, receiver) {
        if (property === "$transaction") {
          return (fn: (tx: unknown) => Promise<unknown>, options?: unknown) =>
            target.$transaction(
              (tx) =>
                fn(
                  new Proxy(tx, {
                    get(txTarget, txProperty, txReceiver) {
                      if (txProperty === "auditLog") {
                        return {
                          create: () => Promise.reject(new Error("simulated failure")),
                        };
                      }
                      return Reflect.get(txTarget, txProperty, txReceiver);
                    },
                  }),
                ),
              options as never,
            );
        }
        return Reflect.get(target, property, receiver);
      },
    });

    await expect(
      provisionOrganization(
        actor,
        { name: "Atomic Org", slug, admin: { name: "Atomic Admin", email, password: randomPassword() } },
        { db: failingDb },
      ),
    ).rejects.toThrow("simulated failure");

    expect(await db.organization.findUnique({ where: { slug } })).toBeNull();
    expect(await db.user.findUnique({ where: { email } })).toBeNull();
  });

  it("the audit log cannot be modified or deleted", async () => {
    const superAdmin = await createSuperAdmin(db);
    const org = await provision(superAdmin.id);
    const entry = await db.auditLog.findFirstOrThrow({ where: { entityId: org.organizationId } });
    await expect(
      db.auditLog.update({ where: { id: entry.id }, data: { action: "tampered" } }),
    ).rejects.toThrow();
    await expect(db.auditLog.delete({ where: { id: entry.id } })).rejects.toThrow();
  });
});
