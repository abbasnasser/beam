import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { getOrganizationSettings } from "@/modules/organizations/service";
import { getWorkforceSettings } from "@/modules/workforce/service";

import { ActionForm } from "../_workforce/action-form";
import { updateWorkforceSettingsAction } from "../_workforce/actions";
import { EMPLOYMENT_TYPE_OPTIONS } from "../_workforce/format";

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
  const workforce = hasTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW)
    ? await getWorkforceSettings(getDb(), ctx)
    : null;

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
      {workforce ? (
        <div className="mt-6">
          <ActionForm
            action={updateWorkforceSettingsAction.bind(null, ctx.organizationSlug)}
            title="Workforce defaults"
            description="Employee numbering and department rules. Changing these never rewrites existing records."
            disabled={!hasTenantPermission(ctx, PERMISSIONS.SETTINGS_UPDATE)}
            submitLabel="Save workforce defaults"
            fields={[
              {
                name: "multipleDepartmentAssignments",
                label: "Allow employees in more than one department",
                kind: "checkbox",
                wide: true,
                defaultValue: workforce.multipleDepartmentAssignments,
              },
              {
                name: "employeeNumberPrefix",
                label: "Working ID prefix",
                defaultValue: workforce.employeeNumberPrefix,
                hint: "Up to 10 letters, numbers or hyphens.",
              },
              {
                name: "employeeNumberDigits",
                label: "Working ID digits",
                kind: "number",
                defaultValue: String(workforce.employeeNumberDigits),
                hint: "Between 3 and 10.",
              },
              {
                name: "defaultEmploymentType",
                label: "Default employment type",
                kind: "select",
                options: EMPLOYMENT_TYPE_OPTIONS,
                defaultValue: workforce.defaultEmploymentType,
              },
            ]}
          />
        </div>
      ) : null}
    </PageContainer>
  );
}
