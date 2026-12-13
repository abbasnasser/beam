"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { navigationRegistry, type NavigationKey } from "@/config/navigation";
import { cn } from "@/lib/utils";

interface SidebarNavProps {
  navigation: NavigationKey;
  basePath: string;
  /** Caller's permissions, used only to hide links they cannot open. */
  permissions?: readonly string[];
  onNavigate?: () => void;
}

function joinPath(basePath: string, segment: string): string {
  return segment ? `${basePath.replace(/\/$/, "")}/${segment}` : basePath;
}

export function SidebarNav({ navigation, basePath, permissions = [], onNavigate }: SidebarNavProps) {
  const pathname = usePathname();
  const allowed = new Set(permissions);
  const sections = navigationRegistry[navigation]
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !item.permission || allowed.has(item.permission)),
    }))
    .filter((section) => section.items.length > 0);

  return (
    <nav aria-label="Main" className="flex flex-col gap-6">
      {sections.map((section, index) => (
        <div key={section.title ?? index} className="flex flex-col gap-1">
          {section.title ? (
            <p className="px-3 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {section.title}
            </p>
          ) : null}
          {section.items.map((item) => {
            const href = joinPath(basePath, item.segment);
            const active = item.exact
              ? pathname === href
              : pathname === href || pathname.startsWith(`${href}/`);
            const Icon = item.icon;
            return (
              <Link
                key={href}
                href={href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  "focus-visible:ring-3 focus-visible:ring-sidebar-ring/50 focus-visible:outline-none",
                  active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.title}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
