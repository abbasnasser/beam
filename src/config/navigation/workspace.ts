import {
  BanknoteIcon,
  BriefcaseIcon,
  CalendarDaysIcon,
  Building2Icon,
  IdCardIcon,
  LayoutDashboard,
  SettingsIcon,
  UsersIcon,
  WalletIcon,
} from "lucide-react";

import type { NavSection } from "@/components/navigation/types";
import { ORGANIZATION_PERMISSIONS } from "@/lib/permissions/catalog";

/**
 * Organization workspace navigation. Separate from platform navigation.
 * Items are hidden when the caller lacks the permission; the server still
 * enforces every permission regardless of what is shown.
 */
export const workspaceNavigation: readonly NavSection[] = [
  {
    items: [{ title: "Overview", segment: "", icon: LayoutDashboard, exact: true }],
  },
  {
    title: "Me",
    items: [
      {
        title: "My profile",
        segment: "me",
        icon: IdCardIcon,
        permission: ORGANIZATION_PERMISSIONS.WORKSPACE_ACCESS,
      },
    ],
  },
  {
    title: "Workforce",
    items: [
      {
        title: "Employees",
        segment: "employees",
        icon: IdCardIcon,
        permission: ORGANIZATION_PERMISSIONS.EMPLOYEES_VIEW,
      },
      {
        title: "Departments",
        segment: "departments",
        icon: Building2Icon,
        permission: ORGANIZATION_PERMISSIONS.DEPARTMENTS_VIEW,
      },
      {
        title: "Job types",
        segment: "job-types",
        icon: BriefcaseIcon,
        permission: ORGANIZATION_PERMISSIONS.JOB_TYPES_VIEW,
      },
      {
        title: "Attendance",
        segment: "attendance",
        icon: IdCardIcon,
        permission: ORGANIZATION_PERMISSIONS.ATTENDANCE_VIEW,
      },
      {
        title: "Compensation",
        segment: "compensation",
        icon: BanknoteIcon,
        permission: ORGANIZATION_PERMISSIONS.COMPENSATION_VIEW,
      },
      {
        title: "Payroll",
        segment: "payroll",
        icon: WalletIcon,
        permission: ORGANIZATION_PERMISSIONS.PAYROLL_VIEW,
      },
    ],
  },
  {
    title: "Scheduling",
    items: [
      {
        title: "Schedules",
        segment: "schedules",
        icon: CalendarDaysIcon,
        permission: ORGANIZATION_PERMISSIONS.SCHEDULES_VIEW,
      },
      {
        title: "Shift templates",
        segment: "schedules/templates",
        icon: CalendarDaysIcon,
        permission: ORGANIZATION_PERMISSIONS.SCHEDULES_VIEW,
      },
      {
        title: "Leave & availability",
        segment: "schedules/people",
        icon: CalendarDaysIcon,
        permission: ORGANIZATION_PERMISSIONS.SCHEDULES_VIEW,
      },
      {
        title: "My schedule",
        segment: "my-schedule",
        icon: CalendarDaysIcon,
        permission: ORGANIZATION_PERMISSIONS.WORKSPACE_ACCESS,
      },
    ],
  },
  {
    title: "Administration",
    items: [
      {
        title: "Members",
        segment: "members",
        icon: UsersIcon,
        permission: ORGANIZATION_PERMISSIONS.MEMBERS_READ,
      },
      {
        title: "Settings",
        segment: "settings",
        icon: SettingsIcon,
        permission: ORGANIZATION_PERMISSIONS.SETTINGS_READ,
      },
    ],
  },
];
