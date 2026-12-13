/**
 * Seed: `npm run db:seed` (also run by `prisma migrate reset`).
 *
 * Idempotent. It:
 *   1. syncs the permission catalogue (src/lib/permissions/catalog.ts);
 *   2. syncs the system roles and their permissions;
 *   3. optionally creates the first Super Admin from SEED_SUPER_ADMIN_* env
 *      variables. No credentials are hard-coded; if the variables are empty,
 *      no user is created.
 */
import "dotenv/config";

import { hashPassword } from "better-auth/crypto";
import { z } from "zod";

import { serverEnvSchema } from "../src/config/env.schema";
import { PASSWORD_POLICY } from "../src/lib/auth/constants";
import { createPrismaClient } from "../src/lib/db/create-client";
import {
  PERMISSION_DESCRIPTIONS,
  SYSTEM_ROLE_DEFINITIONS,
  SYSTEM_ROLES,
  isPlatformPermission,
  type Permission,
} from "../src/lib/permissions/catalog";

const seedEnvSchema = z.object({
  SEED_SUPER_ADMIN_EMAIL: z.preprocess((v) => (v === "" ? undefined : v), z.email().toLowerCase().optional()),
  SEED_SUPER_ADMIN_NAME: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(2).optional()),
  SEED_SUPER_ADMIN_PASSWORD: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.string().min(PASSWORD_POLICY.minLength).max(PASSWORD_POLICY.maxLength).optional(),
  ),
});

async function main(): Promise<void> {
  const { DATABASE_URL } = serverEnvSchema.pick({ DATABASE_URL: true }).parse(process.env);
  const seedEnv = seedEnvSchema.parse(process.env);
  const db = createPrismaClient({ connectionString: DATABASE_URL });

  try {
    // 1. Permissions.
    const permissionIds = new Map<Permission, string>();
    for (const [key, description] of Object.entries(PERMISSION_DESCRIPTIONS) as [Permission, string][]) {
      const scope = isPlatformPermission(key) ? "PLATFORM" : "ORGANIZATION";
      const permission = await db.permission.upsert({
        where: { key },
        create: { key, scope, description },
        update: { scope, description },
        select: { id: true },
      });
      permissionIds.set(key, permission.id);
    }
    console.log(`Permissions synced: ${permissionIds.size}`);

    // 2. System roles and their permissions.
    const roleIds = new Map<string, string>();
    for (const definition of SYSTEM_ROLE_DEFINITIONS) {
      const existing = await db.role.findFirst({
        where: { key: definition.key, scope: definition.scope, organizationId: null },
        select: { id: true },
      });
      const role = existing
        ? await db.role.update({
            where: { id: existing.id },
            data: { name: definition.name, description: definition.description, isSystem: true },
            select: { id: true },
          })
        : await db.role.create({
            data: {
              key: definition.key,
              scope: definition.scope,
              name: definition.name,
              description: definition.description,
              isSystem: true,
            },
            select: { id: true },
          });
      roleIds.set(definition.key, role.id);

      const wanted = definition.permissions.map((key) => permissionIds.get(key)!);
      await db.$transaction([
        db.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: { notIn: wanted } } }),
        db.rolePermission.createMany({
          data: wanted.map((permissionId) => ({ roleId: role.id, permissionId })),
          skipDuplicates: true,
        }),
      ]);
    }
    console.log(`System roles synced: ${[...roleIds.keys()].join(", ")}`);

    // 3. Optional first Super Admin.
    const {
      SEED_SUPER_ADMIN_EMAIL: email,
      SEED_SUPER_ADMIN_NAME: name,
      SEED_SUPER_ADMIN_PASSWORD: password,
    } = seedEnv;
    if (!email) {
      console.log("SEED_SUPER_ADMIN_EMAIL is empty: no Super Admin created.");
      return;
    }

    let user = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) {
      if (!password || !name) {
        throw new Error(
          "SEED_SUPER_ADMIN_NAME and SEED_SUPER_ADMIN_PASSWORD are required to create the Super Admin.",
        );
      }
      const passwordHash = await hashPassword(password);
      user = await db.$transaction(async (tx) => {
        const created = await tx.user.create({ data: { email, name }, select: { id: true } });
        await tx.account.create({
          data: {
            userId: created.id,
            accountId: created.id,
            providerId: "credential",
            password: passwordHash,
          },
        });
        return created;
      });
      console.log(`Super Admin account created: ${email}`);
    } else {
      console.log(`Super Admin account already exists: ${email} (password left unchanged)`);
    }

    const superAdminRoleId = roleIds.get(SYSTEM_ROLES.SUPER_ADMIN)!;
    const assignment = await db.userRole.findFirst({
      where: { userId: user.id, roleId: superAdminRoleId, organizationId: null },
      select: { id: true },
    });
    if (!assignment) {
      await db.$transaction([
        db.userRole.create({ data: { userId: user.id, roleId: superAdminRoleId } }),
        db.auditLog.create({
          data: {
            action: "platform.role_assigned",
            entityType: "user",
            entityId: user.id,
            metadata: { role: SYSTEM_ROLES.SUPER_ADMIN, source: "seed" },
          },
        }),
      ]);
      console.log("SUPER_ADMIN role assigned.");
    }
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
