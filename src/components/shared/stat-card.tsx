import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

interface StatCardProps {
  /** Small caption above the figure, e.g. "Overview" or "Active employees". */
  label: string;
  value: ReactNode;
  /** Secondary text under the figure, e.g. a unit or period. */
  hint?: ReactNode;
  /** Right-aligned content in the card header, e.g. a date range picker. */
  actions?: ReactNode;
  className?: string;
}

/** Summary tile: a caption, a large figure and optional controls. */
export function StatCard({ label, value, hint, actions, className }: StatCardProps) {
  return (
    <section className={cn("flex flex-col gap-4 rounded-2xl border bg-card p-5", className)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-muted-foreground">{label}</h2>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-3xl font-semibold tracking-tight text-foreground tabular-nums">{value}</p>
          {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
        </div>
      </div>
    </section>
  );
}
