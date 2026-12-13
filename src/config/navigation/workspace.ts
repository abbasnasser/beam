import { LayoutDashboard, SettingsIcon, UsersIcon } from "lucide-react";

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
