import { LayoutDashboard } from "lucide-react";

import type { NavSection } from "@/components/navigation/types";

/**
 * Platform administration navigation (ShiftPay operators only).
 * Kept separate from the workspace navigation on purpose: the two
 * environments have different audiences, permissions and lifecycles.
 * Items are added as each platform feature ships; no links to pages that
 * do not exist yet.
 */
export const platformNavigation: readonly NavSection[] = [
  {
    items: [{ title: "Overview", segment: "", icon: LayoutDashboard, exact: true }],
  },
];
