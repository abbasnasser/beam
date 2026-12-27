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
  EMPLOYEES_VIEW: "employees:view",
  EMPLOYEES_CREATE: "employees:create",
  EMPLOYEES_UPDATE: "employees:update",
  EMPLOYEES_ARCHIVE: "employees:archive",
  EMPLOYEE_ACCOUNTS_MANAGE: "employee_accounts:manage",
  DEPARTMENTS_VIEW: "departments:view",
  DEPARTMENTS_CREATE: "departments:create",
  DEPARTMENTS_UPDATE: "departments:update",
  DEPARTMENTS_MANAGE: "departments:manage",
  JOB_TYPES_VIEW: "job_types:view",
  JOB_TYPES_MANAGE: "job_types:manage",
  COMPENSATION_VIEW: "compensation:view",
  COMPENSATION_CREATE: "compensation:create",
  COMPENSATION_UPDATE: "compensation:update",
  COMPENSATION_MANAGE_RULES: "compensation:manage_rules",
  COMPENSATION_VIEW_HISTORY: "compensation:view_history",
  SCHEDULES_VIEW: "schedules:view",
  SCHEDULES_CREATE: "schedules:create",
  SCHEDULES_UPDATE: "schedules:update",
  SCHEDULES_DELETE_DRAFT: "schedules:delete_draft",
  SCHEDULES_GENERATE: "schedules:generate",
  SCHEDULES_EDIT_ASSIGNMENTS: "schedules:edit_assignments",
  SCHEDULES_LOCK_ASSIGNMENTS: "schedules:lock_assignments",
  SCHEDULES_SUBMIT: "schedules:submit",
  SCHEDULES_APPROVE: "schedules:approve",
  SCHEDULES_PUBLISH: "schedules:publish",
  SCHEDULES_ARCHIVE: "schedules:archive",
  SCHEDULES_MANAGE_TEMPLATES: "schedules:manage_templates",
  SCHEDULES_MANAGE_STAFFING: "schedules:manage_staffing_requirements",
  SCHEDULES_MANAGE_AVAILABILITY: "schedules:manage_availability",
  LEAVE_MANAGE: "leave:manage",
  ATTENDANCE_VIEW: "attendance:view",
  ATTENDANCE_UPLOAD: "attendance:upload",
  ATTENDANCE_REVIEW: "attendance:review",
  ATTENDANCE_APPROVE: "attendance:approve",
  PAYROLL_VIEW: "payroll:view",
  PAYROLL_PREPARE: "payroll:prepare",
  PAYROLL_APPROVE: "payroll:approve",
  PAYROLL_EXPORT: "payroll:export",
  PAYROLL_MANAGE_SETTINGS: "payroll:manage_settings",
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
  "employees:view": "View employee records and employment history",
  "employees:create": "Create employee records",
  "employees:update": "Edit employee profiles, status, department transfers and job types",
  "employees:archive": "Archive employee records (history is kept)",
  "employee_accounts:manage": "Link, disable and revoke employee login access",
  "departments:view": "View departments and their employees",
  "departments:create": "Create departments",
  "departments:update": "Edit department details",
  "departments:manage": "Activate or deactivate departments and assign managers",
  "job_types:view": "View job types",
  "job_types:manage": "Create and configure job types",
  "schedules:view": "View schedules, shift templates and published rosters",
  "schedules:create": "Create monthly schedules",
  "schedules:update": "Update schedule details and move versions forward",
  "schedules:delete_draft": "Delete draft schedules",
  "schedules:generate": "Run schedule generation proposals",
  "schedules:edit_assignments": "Add, move and remove shift assignments",
  "schedules:lock_assignments": "Lock and unlock individual assignments",
  "schedules:submit": "Submit a schedule for approval",
  "schedules:approve": "Approve or return a submitted schedule",
  "schedules:publish": "Publish an approved schedule",
  "schedules:archive": "Archive superseded schedules",
  "schedules:manage_templates": "Create and change shift templates",
  "schedules:manage_staffing_requirements": "Configure staffing requirements",
  "schedules:manage_availability": "Set employee availability and rest rules",
  "leave:manage": "Record and decide leave requests",
  "attendance:view": "View attendance imports and reconciliations",
  "attendance:upload": "Upload attendance documents for an employee",
  "attendance:review": "Correct and submit attendance reconciliations",
  "attendance:approve": "Approve or return attendance reconciliations",
  "payroll:view": "View payroll runs, including every amount in them",
  "payroll:prepare": "Calculate, adjust and submit payroll runs",
  "payroll:approve": "Approve or return a submitted payroll run",
  "payroll:export": "Download an approved payroll run",
  "payroll:manage_settings": "Set the organization's pay rules",
  "compensation:view": "View current salaries, components and assignments",
  "compensation:create": "Create components and assignments, and record a first salary",
  "compensation:update": "Change salaries, components and assignments",
  "compensation:manage_rules": "Create and change formula rules and run previews",
  "compensation:view_history": "View salary and assignment history",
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
