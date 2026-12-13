import type { ReactNode } from "react";

import { BrandMark } from "@/components/shared/brand-mark";
import type { NavigationKey } from "@/config/navigation";

import { SidebarNav } from "./sidebar-nav";

interface SidebarProps {
  navigation: NavigationKey;
  basePath: string;
  caption?: string;
  permissions?: readonly string[];
  footer?: ReactNode;
}

/** Fixed desktop sidebar (lg and up). Mobile uses <MobileNav />. */
export function Sidebar({ navigation, basePath, caption, permissions, footer }: SidebarProps) {
  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar lg:flex">
      <div className="flex h-16 items-center border-b border-sidebar-border px-5">
        <BrandMark caption={caption} />
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-5">
        <SidebarNav navigation={navigation} basePath={basePath} permissions={permissions} />
      </div>
      {footer ? <div className="border-t border-sidebar-border p-3">{footer}</div> : null}
    </aside>
  );
}
