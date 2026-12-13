import type { PrismaClient } from "@/generated/prisma/client";

import type { AuthenticatedUser } from "./types";

/**
 * Builds the AuthenticatedUser for a session's user, or returns null when the
 * account must not be usable (missing, soft-deleted, suspended, deactivated).
 * Framework-agnostic so it can be unit/integration tested without Next.js.
 */
export async function loadAuthenticatedUser(
  db: PrismaClient,
  userId: string,
  sessionId: string,
): Promise<AuthenticatedUser | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      status: true,
      deletedAt: true,
      userRoles: {
        where: { organizationId: null, role: { scope: "PLATFORM" } },
        select: {
          role: {
            select: { key: true, rolePermissions: { select: { permission: { select: { key: true } } } } },
          },
        },
      },
    },
  });

  if (!user || user.deletedAt || user.status !== "ACTIVE") {
    return null;
  }

  const platformRoles = user.userRoles.map((assignment) => assignment.role.key);
  const platformPermissions = new Set(
    user.userRoles.flatMap((assignment) =>
      assignment.role.rolePermissions.map((rolePermission) => rolePermission.permission.key),
    ),
  );

  return {
    userId: user.id,
    sessionId,
    email: user.email,
    name: user.name,
    platformRoles,
    platformPermissions,
  };
}
