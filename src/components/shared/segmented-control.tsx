import Link from "next/link";

import { cn } from "@/lib/utils";

export interface SegmentedOption {
  label: string;
  href: string;
  active: boolean;
}

/** Pill-style filter tabs ("All / Send / Receive"). Each option is a link so filters stay in the URL. */
export function SegmentedControl({ options, label }: { options: readonly SegmentedOption[]; label: string }) {
  return (
    <nav aria-label={label} className="inline-flex items-center gap-1 rounded-full bg-muted p-1">
      {options.map((option) => (
        <Link
          key={option.href}
          href={option.href}
          aria-current={option.active ? "page" : undefined}
          className={cn(
            "rounded-full px-4 py-1.5 text-sm font-medium transition-colors",
            option.active
              ? "bg-foreground text-background shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </Link>
      ))}
    </nav>
  );
}
