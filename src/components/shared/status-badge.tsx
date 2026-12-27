import { CheckCircle2, Clock, PauseCircle, XCircle, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

interface Tone {
  className: string;
  icon: LucideIcon;
}

/** Pill tones keyed by lifecycle status. Colours come from theme tokens only. */
const TONES: Record<string, Tone> = {
  ACTIVE: { className: "bg-success/12 text-success", icon: CheckCircle2 },
  PENDING: { className: "bg-muted text-muted-foreground", icon: Clock },
  DRAFT: { className: "bg-muted text-muted-foreground", icon: Clock },
  PENDING_APPROVAL: { className: "bg-info/12 text-info", icon: Clock },
  APPROVED: { className: "bg-success/12 text-success", icon: CheckCircle2 },
  RETURNED: { className: "bg-warning/12 text-warning", icon: PauseCircle },
  INVITED: { className: "bg-info/12 text-info", icon: Clock },
  SUSPENDED: { className: "bg-warning/12 text-warning", icon: PauseCircle },
  DEACTIVATED: { className: "bg-muted text-muted-foreground", icon: XCircle },
  ARCHIVED: { className: "bg-muted text-muted-foreground", icon: XCircle },
};

const NEUTRAL_TONE: Tone = { className: "bg-muted text-muted-foreground", icon: XCircle };

/** Rounded status pill with an icon, e.g. "Completed" or "Pending". */
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const words = status.toLowerCase().replace(/_/g, " ");
  const label = words.charAt(0).toUpperCase() + words.slice(1);
  const tone: Tone = TONES[status] ?? NEUTRAL_TONE;
  const Icon = tone.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
        tone.className,
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {label}
    </span>
  );
}
