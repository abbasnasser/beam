import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRightIcon, Building2Icon, ShieldIcon } from "lucide-react";

import { UserMenu } from "@/components/navigation/user-menu";
import { BrandMark } from "@/components/shared/brand-mark";
import { EmptyState } from "@/components/shared/empty-state";
import { LoadingState } from "@/components/shared/loading-state";
import { appConfig } from "@/config/app";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hasPlatformPermission, PERMISSIONS } from "@/lib/permissions";
import { listUserWorkspaces } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Your workspaces" };

/**
 * Post-login landing. Sends the user straight to their only destination, or
 * lets them pick between their workspaces (and platform admin, if allowed).
 */
async function WorkspacePicker() {
  const user = await requireUser();
  const workspaces = await listUserWorkspaces(getDb(), user.userId);
  const canUsePlatform = hasPlatformPermission(user, PERMISSIONS.ACCESS);

  if (!canUsePlatform && workspaces.length === 1) {
    redirect(`${appConfig.routes.workspace}/${workspaces[0]!.slug}`);
  }
  if (canUsePlatform && workspaces.length === 0) {
    redirect(appConfig.routes.platform);
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <BrandMark />
        <UserMenu name={user.name} email={user.email} showPlatformLink={canUsePlatform} />
      </div>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">Your workspaces</h1>
        <p className="text-sm text-muted-foreground">Choose where you want to work.</p>
      </div>
      {workspaces.length === 0 && !canUsePlatform ? (
        <EmptyState
          icon={Building2Icon}
          title="No workspaces yet"
          description="Your account is not a member of any active organization. Contact your administrator."
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {canUsePlatform ? (
            <li>
              <PickerLink
                href={appConfig.routes.platform}
                title="Platform admin"
                subtitle="ShiftPay operators"
              >
                <ShieldIcon className="size-5" />
              </PickerLink>
            </li>
          ) : null}
          {workspaces.map((workspace) => (
            <li key={workspace.slug}>
              <PickerLink
                href={`${appConfig.routes.workspace}/${workspace.slug}`}
                title={workspace.name}
                subtitle={workspace.roles.join(", ") || "Member"}
              >
                <Building2Icon className="size-5" />
              </PickerLink>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function PickerLink({
  href,
  title,
  subtitle,
  children,
}: {
  href: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-4 rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <span className="flex size-10 items-center justify-center rounded-lg bg-secondary text-secondary-foreground">
        {children}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{title}</span>
        <span className="truncate text-sm text-muted-foreground">{subtitle}</span>
      </span>
      <ArrowRightIcon className="size-4 text-muted-foreground" aria-hidden="true" />
    </Link>
  );
}

export default function WorkspacesPage() {
  return (
    <main id="main-content" className="mx-auto flex min-h-svh w-full max-w-xl flex-col gap-6 px-4 py-10">
      <Suspense fallback={<LoadingState label="Loading your workspaces" />}>
        <WorkspacePicker />
      </Suspense>
    </main>
  );
}
