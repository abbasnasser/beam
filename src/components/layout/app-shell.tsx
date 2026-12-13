import type { ReactNode } from "react";

import { Sidebar } from "@/components/navigation/sidebar";
import { TopNav } from "@/components/navigation/top-nav";
import type { NavigationKey } from "@/config/navigation";

interface AppShellProps {
  navigation: NavigationKey;
  basePath: string;
  /** Caption under the brand, e.g. "Platform admin" or the organization name. */
  caption?: string;
  topStart?: ReactNode;
  topEnd?: ReactNode;
  sidebarFooter?: ReactNode;
  children: ReactNode;
}

/**
 * Authenticated application frame: sidebar + top navigation + main area.
 * Used by both the platform and workspace layouts with their own navigation.
 */
export function AppShell({
  navigation,
  basePath,
  caption,
  topStart,
  topEnd,
  sidebarFooter,
  children,
}: AppShellProps) {
  return (
    <div className="flex min-h-svh">
      <Sidebar navigation={navigation} basePath={basePath} caption={caption} footer={sidebarFooter} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopNav navigation={navigation} basePath={basePath} caption={caption} start={topStart} end={topEnd} />
        <main id="main-content" className="flex-1">
          {children}
        </main>
      </div>
    </div>
  );
}
