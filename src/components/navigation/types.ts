import type { LucideIcon } from "lucide-react";

export interface NavItem {
  title: string;
  /** Path relative to the shell's base path ("" is the base path itself). */
  segment: string;
  icon: LucideIcon;
  /** Match only the exact path (used for overview/home items). */
  exact?: boolean;
  /**
   * Permission needed to SEE the link. Purely cosmetic: the page and every
   * action behind it re-check the permission on the server.
   */
  permission?: string;
}

export interface NavSection {
  title?: string;
  items: readonly NavItem[];
}

export interface BreadcrumbEntry {
  label: string;
  href?: string;
}

export interface WorkspaceOption {
  slug: string;
  name: string;
}
