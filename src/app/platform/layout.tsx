import { AppShell } from "@/components/layout/app-shell";
import { appConfig } from "@/config/app";

/**
 * Platform administration boundary (ShiftPay operators).
 * Uses its own navigation, separate from organization workspaces.
 * Platform-role enforcement is added in the authentication phase.
 */
export default function PlatformLayout({ children }: LayoutProps<"/platform">) {
  return (
    <AppShell navigation="platform" basePath={appConfig.routes.platform} caption="Platform admin">
      {children}
    </AppShell>
  );
}
