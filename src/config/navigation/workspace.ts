import { LayoutDashboard } from "lucide-react";

import type { NavSection } from "@/components/navigation/types";

/**
 * Organization workspace navigation (organization admins, managers and
 * employees). Separate from platform navigation. Visibility per item will be
 * filtered by the caller's organization permissions once RBAC exists; the
 * server still enforces every permission regardless of what is shown.
 */
export const workspaceNavigation: readonly NavSection[] = [
  {
    items: [{ title: "Overview", segment: "", icon: LayoutDashboard, exact: true }],
  },
];
