import type { ReactNode } from "react";

import { Sidebar } from "@/components/navigation/sidebar";
import { TopNav } from "@/components/navigation/top-nav";
import type { NavigationKey } from "@/config/navigation";

interface AppShellProps {
  navigation: NavigationKey;
  basePath: string;
  /** Caption under the brand, e.g. "Platform admin" or the organization name. */
  caption?: string;
  /** Caller's permissions; only used to hide navigation links. */
  permissions?: readonly string[];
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
  permissions,
  topStart,
  topEnd,
  sidebarFooter,
  children,
}: AppShellProps) {
  return (
    <div className="flex min-h-svh">
      <Sidebar
        navigation={navigation}
        basePath={basePath}
        caption={caption}
        permissions={permissions}
        footer={sidebarFooter}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopNav
          navigation={navigation}
          basePath={basePath}
          caption={caption}
          permissions={permissions}
          start={topStart}
          end={topEnd}
        />
        <main id="main-content" className="flex-1">
          {children}
        </main>
      </div>
    </div>
  );
}

/** Placeholder frame shown while the session and tenant are resolved. */
export function AppShellSkeleton({ children }: { children?: ReactNode }) {
  return (
    <div className="flex min-h-svh">
      <aside className="hidden w-64 shrink-0 border-r border-sidebar-border bg-sidebar lg:block" />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="h-16 border-b bg-card" />
        <main id="main-content" className="flex-1">
          {children}
        </main>
      </div>
    </div>
  );
}
