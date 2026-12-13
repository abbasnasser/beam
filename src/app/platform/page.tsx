import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { appConfig } from "@/config/app";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hasPlatformPermission, PERMISSIONS } from "@/lib/permissions";
import { getPlatformSummary } from "@/modules/organizations/service";

export const metadata: Metadata = { title: "Platform overview" };

export default async function PlatformOverviewPage() {
  const user = await requireUser();
  const summary = await getPlatformSummary(getDb(), user);
  const canCreate = hasPlatformPermission(user, PERMISSIONS.ORGANIZATIONS_CREATE);

  const stats = [
    { label: "Organizations", value: summary.organizations },
    { label: "Active organizations", value: summary.activeOrganizations },
    { label: "User accounts", value: summary.users },
  ];

  return (
    <PageContainer>
      <PageHeader
        title="Platform overview"
        description="Organization workspaces and accounts across ShiftPay."
        breadcrumbs={[{ label: "Platform" }]}
        actions={
          canCreate ? (
            <Button
              render={<Link href={`${appConfig.routes.platform}/organizations/new`} />}
              nativeButton={false}
            >
              <PlusIcon />
              New organization
            </Button>
          ) : null
        }
      />
      <div className="grid gap-4 sm:grid-cols-3">
        {stats.map((stat) => (
          <Card key={stat.label}>
            <CardHeader>
              <CardDescription>{stat.label}</CardDescription>
              <CardTitle className="text-3xl tabular-nums">{stat.value}</CardTitle>
            </CardHeader>
          </Card>
        ))}
      </div>
    </PageContainer>
  );
}
