import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { getOrganizationSettings } from "@/modules/organizations/service";

import { SettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({ params }: PageProps<"/workspace/[orgSlug]/settings">) {
  const ctx = await getTenantContext((await params).orgSlug);
  const breadcrumbs = [
    { label: ctx.organizationName, href: `${appConfig.routes.workspace}/${ctx.organizationSlug}` },
    { label: "Settings" },
  ];

  if (!hasTenantPermission(ctx, PERMISSIONS.SETTINGS_READ)) {
    return (
      <PageContainer width="narrow">
        <PageHeader title="Settings" breadcrumbs={breadcrumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const settings = await getOrganizationSettings(getDb(), ctx);

  return (
    <PageContainer width="narrow">
      <PageHeader
        title="Settings"
        description="Workspace defaults used across scheduling and payroll."
        breadcrumbs={breadcrumbs}
      />
      <SettingsForm
        orgSlug={ctx.organizationSlug}
        canEdit={hasTenantPermission(ctx, PERMISSIONS.SETTINGS_UPDATE)}
        initial={{
          timezone: settings.timezone,
          locale: settings.locale,
          currency: settings.currency,
          weekStartsOn: String(settings.weekStartsOn),
        }}
      />
    </PageContainer>
  );
}
