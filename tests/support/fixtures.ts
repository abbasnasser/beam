import { randomBytes, randomUUID } from "node:crypto";

import { hashPassword } from "better-auth/crypto";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadAuthenticatedUser } from "@/lib/auth/principal";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { SYSTEM_ROLES, type SystemRoleKey } from "@/lib/permissions/catalog";

/** Random per-run identifiers and passwords: no credentials are hard-coded. */
export const uniqueSuffix = () => randomUUID().slice(0, 8);
export const randomPassword = () => `${randomBytes(18).toString("base64url")}aA1!`;

export async function getSystemRoleId(db: PrismaClient, key: SystemRoleKey): Promise<string> {
  const role = await db.role.findFirstOrThrow({ where: { key, organizationId: null }, select: { id: true } });
  return role.id;
}

export async function createUser(
  db: PrismaClient,
  options: { name?: string; email?: string; password?: string } = {},
) {
  const suffix = uniqueSuffix();
  const email = options.email ?? `user-${suffix}@example.test`;
  const password = options.password ?? randomPassword();
  const user = await db.user.create({
    data: { name: options.name ?? `User ${suffix}`, email },
    select: { id: true, email: true },
  });
  await db.account.create({
    data: {
      userId: user.id,
      accountId: user.id,
      providerId: "credential",
      password: await hashPassword(password),
    },
  });
  return { ...user, password };
}

export async function createSuperAdmin(db: PrismaClient) {
  const user = await createUser(db, { name: "Test Super Admin" });
  await db.userRole.create({
    data: { userId: user.id, roleId: await getSystemRoleId(db, SYSTEM_ROLES.SUPER_ADMIN) },
  });
  return user;
}

/** Adds an existing user to an organization with one organization role. */
export async function addMember(
  db: PrismaClient,
  organizationId: string,
  userId: string,
  roleKey: SystemRoleKey,
  status: "ACTIVE" | "SUSPENDED" | "INVITED" = "ACTIVE",
) {
  const membership = await db.organizationMembership.create({
    data: { organizationId, userId, status, joinedAt: new Date() },
    select: { id: true },
  });
  await db.userRole.create({
    data: {
      userId,
      roleId: await getSystemRoleId(db, roleKey),
      organizationId,
      membershipId: membership.id,
    },
  });
  return membership;
}

export async function principal(db: PrismaClient, userId: string): Promise<AuthenticatedUser> {
  const user = await loadAuthenticatedUser(db, userId, "test-session");
  if (!user) {
    throw new Error("User is not active");
  }
  return user;
}
