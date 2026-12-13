import { Suspense, type ReactNode } from "react";

import { AppShell, AppShellSkeleton } from "@/components/layout/app-shell";
import { PageContainer } from "@/components/layout/page-container";
import { UserMenu } from "@/components/navigation/user-menu";
import { AccessDenied } from "@/components/shared/access-denied";
import { LoadingState } from "@/components/shared/loading-state";
import { appConfig } from "@/config/app";
import { requireUser } from "@/lib/auth/session";
import { hasPlatformPermission, PERMISSIONS } from "@/lib/permissions";

/**
 * Platform administration boundary (ShiftPay operators).
 * Requires platform:access. Uses its own navigation, separate from workspaces.
 * Each page and action re-checks its specific permission on the server.
 */
async function PlatformFrame({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const allowed = hasPlatformPermission(user, PERMISSIONS.ACCESS);

  return (
    <AppShell
      navigation="platform"
      basePath={appConfig.routes.platform}
      caption="Platform admin"
      permissions={allowed ? [...user.platformPermissions] : []}
      topStart={<span className="text-sm font-semibold">Platform administration</span>}
      topEnd={<UserMenu name={user.name} email={user.email} showPlatformLink={allowed} />}
    >
      {allowed ? (
        children
      ) : (
        <PageContainer>
          <AccessDenied description="Platform administration is restricted to ShiftPay operators." />
        </PageContainer>
      )}
    </AppShell>
  );
}

export default function PlatformLayout({ children }: LayoutProps<"/platform">) {
  return (
    <Suspense
      fallback={
        <AppShellSkeleton>
          <PageContainer>
            <LoadingState />
          </PageContainer>
        </AppShellSkeleton>
      }
    >
      <PlatformFrame>{children}</PlatformFrame>
    </Suspense>
  );
}
