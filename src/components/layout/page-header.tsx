import type { ReactNode } from "react";

import { Breadcrumbs } from "@/components/navigation/breadcrumbs";
import type { BreadcrumbEntry } from "@/components/navigation/types";

interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  breadcrumbs?: readonly BreadcrumbEntry[];
  /** Primary page actions, right-aligned on wide screens. */
  actions?: ReactNode;
}

export function PageHeader({ title, description, breadcrumbs, actions }: PageHeaderProps) {
  return (
    <div className="flex flex-col gap-3">
      {breadcrumbs?.length ? <Breadcrumbs items={breadcrumbs} /> : null}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}
