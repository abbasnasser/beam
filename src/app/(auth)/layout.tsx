import { BrandMark } from "@/components/shared/brand-mark";

/**
 * Layout boundary for authentication pages (sign in, password reset,
 * invitation acceptance). Deliberately has no application navigation.
 */
export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-8 px-4 py-12">
      <BrandMark />
      <main id="main-content" className="w-full max-w-sm">
        {children}
      </main>
    </div>
  );
}
