import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { countMembers } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Overview" };

export default async function WorkspaceOverviewPage({ params }: PageProps<"/workspace/[orgSlug]">) {
  const ctx = await getTenantContext((await params).orgSlug);
  const memberCount = hasTenantPermission(ctx, PERMISSIONS.MEMBERS_READ)
    ? await countMembers(getDb(), ctx)
    : null;

  return (
    <PageContainer>
      <PageHeader
        title={ctx.organizationName}
        description="Workspace overview."
        breadcrumbs={[{ label: ctx.organizationName }]}
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          label="Your role"
          value={<span className="text-2xl">{ctx.roles.length ? ctx.roles.join(", ") : "Member"}</span>}
          hint={`${ctx.permissions.size} permission${ctx.permissions.size === 1 ? "" : "s"} in this organization.`}
        />
        {memberCount !== null ? (
          <StatCard label="Members" value={memberCount} hint="People with access" />
        ) : null}
      </div>
    </PageContainer>
  );
}
