import { cn } from "@/lib/utils";

const TONES: Record<string, string> = {
  ACTIVE: "bg-success/10 text-success ring-success/20",
  INVITED: "bg-info/10 text-info ring-info/20",
  SUSPENDED: "bg-warning/15 text-warning-foreground ring-warning/30",
  DEACTIVATED: "bg-muted text-muted-foreground ring-border",
  ARCHIVED: "bg-muted text-muted-foreground ring-border",
};

/** Consistent semantic colour for lifecycle statuses (ACTIVE, SUSPENDED, ...). */
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const label = status.charAt(0) + status.slice(1).toLowerCase();
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        TONES[status] ?? TONES.DEACTIVATED,
        className,
      )}
    >
      {label}
    </span>
  );
}
