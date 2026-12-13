import { Building2Icon, LayoutDashboard } from "lucide-react";

import type { NavSection } from "@/components/navigation/types";
import { PLATFORM_PERMISSIONS } from "@/lib/permissions/catalog";

/**
 * Platform administration navigation (ShiftPay operators only).
 * Kept separate from the workspace navigation on purpose: the two
 * environments have different audiences, permissions and lifecycles.
 */
export const platformNavigation: readonly NavSection[] = [
  {
    items: [
      { title: "Overview", segment: "", icon: LayoutDashboard, exact: true },
      {
        title: "Organizations",
        segment: "organizations",
        icon: Building2Icon,
        permission: PLATFORM_PERMISSIONS.ORGANIZATIONS_READ,
      },
    ],
  },
];
