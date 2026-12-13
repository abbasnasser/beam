import { Suspense, type ReactNode } from "react";

import { AppShell, AppShellSkeleton } from "@/components/layout/app-shell";
import { PageContainer } from "@/components/layout/page-container";
import { UserMenu } from "@/components/navigation/user-menu";
import { WorkspaceSwitcher } from "@/components/navigation/workspace-switcher";
import { AccessDenied } from "@/components/shared/access-denied";
import { LoadingState } from "@/components/shared/loading-state";
import { appConfig } from "@/config/app";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hasPlatformPermission, hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { listUserWorkspaces } from "@/modules/identity/service";

/**
 * Organization workspace boundary. Resolves the tenant from the URL slug and
 * verifies the caller's active membership (404 otherwise). Uses the
 * workspace navigation, independent from platform navigation.
 */
async function WorkspaceFrame({
  params,
  children,
}: {
  params: Promise<{ orgSlug: string }>;
  children: ReactNode;
}) {
  const { orgSlug } = await params;
  const user = await requireUser();
  const ctx = await getTenantContext(orgSlug);
  const workspaces = await listUserWorkspaces(getDb(), user.userId);
  const canAccess = hasTenantPermission(ctx, PERMISSIONS.WORKSPACE_ACCESS);

  return (
    <AppShell
      navigation="workspace"
      basePath={`${appConfig.routes.workspace}/${ctx.organizationSlug}`}
      caption={ctx.organizationName}
      permissions={canAccess ? [...ctx.permissions] : []}
      topStart={
        <WorkspaceSwitcher
          current={{ slug: ctx.organizationSlug, name: ctx.organizationName }}
          workspaces={workspaces.map(({ slug, name }) => ({ slug, name }))}
        />
      }
      topEnd={
        <UserMenu
          name={user.name}
          email={user.email}
          showPlatformLink={hasPlatformPermission(user, PERMISSIONS.ACCESS)}
        />
      }
    >
      {canAccess ? (
        children
      ) : (
        <PageContainer>
          <AccessDenied description="Your role in this organization does not include workspace access." />
        </PageContainer>
      )}
    </AppShell>
  );
}

export default function WorkspaceLayout({ children, params }: LayoutProps<"/workspace/[orgSlug]">) {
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
      <WorkspaceFrame params={params}>{children}</WorkspaceFrame>
    </Suspense>
  );
}
