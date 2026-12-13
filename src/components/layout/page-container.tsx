import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PageContainerProps {
  children: ReactNode;
  className?: string;
  /** "default" for dashboards and lists, "narrow" for forms and settings. */
  width?: "default" | "narrow";
}

/** Consistent page padding and max width for every application page. */
export function PageContainer({ children, className, width = "default" }: PageContainerProps) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-8",
        width === "default" ? "max-w-7xl" : "max-w-3xl",
        className,
      )}
    >
      {children}
    </div>
  );
}
