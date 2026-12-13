import type { Metadata } from "next";
import Link from "next/link";
import { Building2Icon, PlusIcon } from "lucide-react";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appConfig } from "@/config/app";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hasPlatformPermission, PERMISSIONS } from "@/lib/permissions";
import { listOrganizations } from "@/modules/organizations/service";

export const metadata: Metadata = { title: "Organizations" };

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

export default async function OrganizationsPage() {
  const user = await requireUser();
  const breadcrumbs = [{ label: "Platform", href: appConfig.routes.platform }, { label: "Organizations" }];

  if (!hasPlatformPermission(user, PERMISSIONS.ORGANIZATIONS_READ)) {
    return (
      <PageContainer>
        <PageHeader title="Organizations" breadcrumbs={breadcrumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const organizations = await listOrganizations(getDb(), user);
  const canCreate = hasPlatformPermission(user, PERMISSIONS.ORGANIZATIONS_CREATE);
  const newHref = `${appConfig.routes.platform}/organizations/new`;

  return (
    <PageContainer>
      <PageHeader
        title="Organizations"
        description="Every customer workspace provisioned on ShiftPay."
        breadcrumbs={breadcrumbs}
        actions={
          canCreate ? (
            <Button render={<Link href={newHref} />} nativeButton={false}>
              <PlusIcon />
              New organization
            </Button>
          ) : null
        }
      />
      {organizations.length === 0 ? (
        <EmptyState
          icon={Building2Icon}
          title="No organizations yet"
          description="Provision the first organization workspace to get started."
          action={
            canCreate ? (
              <Button render={<Link href={newHref} />} nativeButton={false}>
                New organization
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Slug</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Members</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {organizations.map((organization) => (
                <TableRow key={organization.id}>
                  <TableCell className="font-medium">{organization.name}</TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {organization.slug}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={organization.status} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{organization._count.memberships}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {dateFormat.format(organization.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </PageContainer>
  );
}
