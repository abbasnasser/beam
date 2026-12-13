import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
        <Card>
          <CardHeader>
            <CardDescription>Your role</CardDescription>
            <CardTitle className="text-lg">{ctx.roles.length ? ctx.roles.join(", ") : "Member"}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            {ctx.permissions.size} permission{ctx.permissions.size === 1 ? "" : "s"} in this organization.
          </CardContent>
        </Card>
        {memberCount !== null ? (
          <Card>
            <CardHeader>
              <CardDescription>Members</CardDescription>
              <CardTitle className="text-3xl tabular-nums">{memberCount}</CardTitle>
            </CardHeader>
          </Card>
        ) : null}
      </div>
    </PageContainer>
  );
}
