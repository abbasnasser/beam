import { cn } from "@/lib/utils";

import { Skeleton } from "@/components/ui/skeleton";

interface LoadingStateProps {
  label?: string;
  /** Number of placeholder rows. */
  rows?: number;
  className?: string;
}

/** Skeleton placeholder used by route-level loading.tsx files and Suspense fallbacks. */
export function LoadingState({ label = "Loading", rows = 3, className }: LoadingStateProps) {
  return (
    <div role="status" aria-live="polite" className={cn("flex flex-col gap-4", className)}>
      <span className="sr-only">{label}…</span>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-4 w-80 max-w-full" />
      <div className="mt-2 flex flex-col gap-3 rounded-xl border bg-card p-6">
        {Array.from({ length: rows }, (_, index) => (
          <Skeleton key={index} className="h-5 w-full" />
        ))}
      </div>
    </div>
  );
}
