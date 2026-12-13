import { AppShell } from "@/components/layout/app-shell";
import { appConfig } from "@/config/app";

/**
 * Organization workspace boundary. Uses the workspace navigation, which is
 * independent from platform navigation. Tenant resolution and membership
 * checks are added in the authentication & multi-tenancy phase.
 */
export default function WorkspaceLayout({ children }: LayoutProps<"/workspace">) {
  return (
    <AppShell navigation="workspace" basePath={appConfig.routes.workspace} caption="Workspace">
      {children}
    </AppShell>
  );
}
