import type { ReactNode } from "react";

import type { NavigationKey } from "@/config/navigation";

import { MobileNav } from "./mobile-nav";

interface TopNavProps {
  navigation: NavigationKey;
  basePath: string;
  caption?: string;
  permissions?: readonly string[];
  /** Left-aligned content after the menu button (e.g. workspace switcher). */
  start?: ReactNode;
  /** Right-aligned content (e.g. user menu). */
  end?: ReactNode;
}

export function TopNav({ navigation, basePath, caption, permissions, start, end }: TopNavProps) {
  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b bg-card/95 px-4 backdrop-blur supports-backdrop-filter:bg-card/80 sm:px-6">
      <MobileNav navigation={navigation} basePath={basePath} caption={caption} permissions={permissions} />
      <div className="flex min-w-0 flex-1 items-center gap-3">{start}</div>
      {end ? <div className="flex items-center gap-2">{end}</div> : null}
    </header>
  );
}
