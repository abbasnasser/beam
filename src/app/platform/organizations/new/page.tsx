import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { appConfig } from "@/config/app";
import { requireUser } from "@/lib/auth/session";
import { hasPlatformPermission, PERMISSIONS } from "@/lib/permissions";

import { ProvisionOrganizationForm } from "./provision-form";

export const metadata: Metadata = { title: "New organization" };

export default async function NewOrganizationPage() {
  const user = await requireUser();
  const breadcrumbs = [
    { label: "Platform", href: appConfig.routes.platform },
    { label: "Organizations", href: `${appConfig.routes.platform}/organizations` },
    { label: "New" },
  ];

  return (
    <PageContainer width="narrow">
      <PageHeader
        title="New organization"
        description="Creates the workspace, its first administrator, default settings and an audit record in one step."
        breadcrumbs={breadcrumbs}
      />
      {hasPlatformPermission(user, PERMISSIONS.ORGANIZATIONS_CREATE) ? (
        <ProvisionOrganizationForm />
      ) : (
        <AccessDenied />
      )}
    </PageContainer>
  );
}
