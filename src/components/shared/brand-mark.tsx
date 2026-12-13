import { cn } from "@/lib/utils";

import { appConfig } from "@/config/app";

interface BrandMarkProps {
  className?: string;
  /** Small caption under the name, e.g. "Platform" or an organization name. */
  caption?: string;
}

export function BrandMark({ className, caption }: BrandMarkProps) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span
        aria-hidden="true"
        className="flex size-8 items-center justify-center rounded-md bg-primary text-sm font-semibold text-primary-foreground"
      >
        SP
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-sm font-semibold text-foreground">{appConfig.name}</span>
        {caption ? <span className="truncate text-xs text-muted-foreground">{caption}</span> : null}
      </span>
    </div>
  );
}
