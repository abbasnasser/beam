/**
 * Permission and system-role catalogue: the single source of truth.
 * The seed script syncs these into the `permissions`, `roles` and
 * `role_permissions` tables; code refers to permissions through `PERMISSIONS`
 * so typos fail at compile time.
 *
 * Platform and organization permissions are separate namespaces. Platform
 * permissions never grant access to an organization's workspace data.
 */

export const PLATFORM_PERMISSIONS = {
  ACCESS: "platform:access",
  ORGANIZATIONS_READ: "platform.organizations:read",
  ORGANIZATIONS_CREATE: "platform.organizations:create",
  AUDIT_READ: "platform.audit:read",
} as const;

export const ORGANIZATION_PERMISSIONS = {
  WORKSPACE_ACCESS: "workspace:access",
  SETTINGS_READ: "organization.settings:read",
  SETTINGS_UPDATE: "organization.settings:update",
  MEMBERS_READ: "organization.members:read",
  MEMBERS_MANAGE: "organization.members:manage",
  ROLES_READ: "organization.roles:read",
  ROLES_MANAGE: "organization.roles:manage",
  AUDIT_READ: "organization.audit:read",
} as const;

export const PERMISSIONS = { ...PLATFORM_PERMISSIONS, ...ORGANIZATION_PERMISSIONS } as const;

export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[keyof typeof PLATFORM_PERMISSIONS];
export type OrganizationPermission = (typeof ORGANIZATION_PERMISSIONS)[keyof typeof ORGANIZATION_PERMISSIONS];
export type Permission = PlatformPermission | OrganizationPermission;

export const PERMISSION_DESCRIPTIONS: Record<Permission, string> = {
  "platform:access": "Open the platform administration area",
  "platform.organizations:read": "View organization workspaces",
  "platform.organizations:create": "Provision new organization workspaces",
  "platform.audit:read": "View the platform audit log",
  "workspace:access": "Open the organization workspace",
  "organization.settings:read": "View organization settings",
  "organization.settings:update": "Change organization settings",
  "organization.members:read": "View organization members",
  "organization.members:manage": "Invite, suspend and remove members",
  "organization.roles:read": "View roles and permissions",
  "organization.roles:manage": "Assign and change roles",
  "organization.audit:read": "View the organization audit log",
};

export const SYSTEM_ROLES = {
  SUPER_ADMIN: "SUPER_ADMIN",
  ORG_ADMIN: "ORG_ADMIN",
  STAFF: "STAFF",
} as const;

export type SystemRoleKey = (typeof SYSTEM_ROLES)[keyof typeof SYSTEM_ROLES];

export interface SystemRoleDefinition {
  key: SystemRoleKey;
  scope: "PLATFORM" | "ORGANIZATION";
  name: string;
  description: string;
  permissions: readonly Permission[];
}

export const SYSTEM_ROLE_DEFINITIONS: readonly SystemRoleDefinition[] = [
  {
    key: "SUPER_ADMIN",
    scope: "PLATFORM",
    name: "Super Admin",
    description: "ShiftPay operator with full platform administration rights. No implicit workspace access.",
    permissions: Object.values(PLATFORM_PERMISSIONS),
  },
  {
    key: "ORG_ADMIN",
    scope: "ORGANIZATION",
    name: "Organization Admin",
    description: "Full control of one organization's workspace.",
    permissions: Object.values(ORGANIZATION_PERMISSIONS),
  },
  {
    key: "STAFF",
    scope: "ORGANIZATION",
    name: "Staff",
    description: "Can open the workspace; no administrative rights.",
    permissions: [ORGANIZATION_PERMISSIONS.WORKSPACE_ACCESS],
  },
];

export function isPlatformPermission(permission: string): permission is PlatformPermission {
  return (Object.values(PLATFORM_PERMISSIONS) as string[]).includes(permission);
}
