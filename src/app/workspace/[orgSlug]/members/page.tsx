import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { StatusBadge } from "@/components/shared/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { listMembers } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Members" };

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

export default async function MembersPage({ params }: PageProps<"/workspace/[orgSlug]/members">) {
  const ctx = await getTenantContext((await params).orgSlug);
  const breadcrumbs = [
    { label: ctx.organizationName, href: `${appConfig.routes.workspace}/${ctx.organizationSlug}` },
    { label: "Members" },
  ];

  if (!hasTenantPermission(ctx, PERMISSIONS.MEMBERS_READ)) {
    return (
      <PageContainer>
        <PageHeader title="Members" breadcrumbs={breadcrumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const members = await listMembers(getDb(), ctx);

  return (
    <PageContainer>
      <PageHeader
        title="Members"
        description="People with access to this workspace."
        breadcrumbs={breadcrumbs}
      />
      <div className="overflow-hidden rounded-2xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Roles</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Joined</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.map((member) => (
              <TableRow key={member.membershipId}>
                <TableCell className="font-medium">{member.user.name}</TableCell>
                <TableCell className="text-muted-foreground">{member.user.email}</TableCell>
                <TableCell>{member.roles.map((role) => role.name).join(", ") || "None"}</TableCell>
                <TableCell>
                  <StatusBadge status={member.status} />
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {member.joinedAt ? dateFormat.format(member.joinedAt) : "Not yet"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </PageContainer>
  );
}
