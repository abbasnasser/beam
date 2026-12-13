import type { NavSection } from "@/components/navigation/types";

import { platformNavigation } from "./platform";
import { workspaceNavigation } from "./workspace";

/**
 * Navigation is referenced by key so Server Components can choose a menu
 * without passing icon components (functions) across the client boundary.
 */
export const navigationRegistry = {
  platform: platformNavigation,
  workspace: workspaceNavigation,
} as const satisfies Record<string, readonly NavSection[]>;

export type NavigationKey = keyof typeof navigationRegistry;
