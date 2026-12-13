import type { Metadata } from "next";
import Link from "next/link";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { StatusBadge } from "@/components/shared/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { listDepartments } from "@/modules/departments/service";
import { listSchedules } from "@/modules/scheduling/service";

import { ActionForm } from "../_workforce/action-form";
import { createScheduleAction } from "../_scheduling/actions";

export const metadata: Metadata = { title: `Schedules · ${appConfig.name}` };

const MONTHS = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1),
  label: new Date(Date.UTC(2000, i, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" }),
}));

export default async function SchedulesPage({ params }: PageProps<"/workspace/[orgSlug]/schedules">) {
  const { orgSlug } = await params;
  const ctx = await getTenantContext(orgSlug);
  const crumbs = [
    { label: ctx.organizationName, href: `/workspace/${ctx.organizationSlug}` },
    { label: "Schedules" },
  ];

  if (!hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Schedules" breadcrumbs={crumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const db = getDb();
  const canSeeDepartments = hasTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_VIEW);
  const [schedules, departmentPage] = await Promise.all([
    listSchedules(db, ctx),
    canSeeDepartments ? listDepartments(db, ctx, { pageSize: 100 }) : Promise.resolve({ items: [] }),
  ]);
  const departments = departmentPage.items;
  const canCreate = hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_CREATE);
  const now = new Date();

  return (
    <PageContainer>
      <PageHeader
        title="Schedules"
        description="Monthly rosters per department. Drafts are edited; published versions are kept as history."
        breadcrumbs={crumbs}
      />
      {canCreate ? (
        <div className="mb-6 max-w-xl">
          <ActionForm
            action={createScheduleAction.bind(null, ctx.organizationSlug)}
            title="New monthly schedule"
            submitLabel="Create schedule"
            fields={[
              {
                name: "departmentId",
                label: "Department",
                kind: "select",
                required: true,
                options: departments.map((d) => ({ value: d.id, label: d.name })),
              },
              {
                name: "year",
                label: "Year",
                kind: "number",
                required: true,
                defaultValue: String(now.getUTCFullYear()),
              },
              {
                name: "month",
                label: "Month",
                kind: "select",
                required: true,
                defaultValue: String(now.getUTCMonth() + 1),
                options: MONTHS,
              },
            ]}
          />
        </div>
      ) : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Department</TableHead>
            <TableHead>Month</TableHead>
            <TableHead>Version</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {schedules.length === 0 ? (
            <TableRow>
              <TableCell colSpan={4} className="text-muted-foreground">
                No schedules yet.
              </TableCell>
            </TableRow>
          ) : (
            schedules.map((s) => (
              <TableRow key={s.id}>
                <TableCell>
                  <Link
                    className="font-medium hover:underline"
                    href={`/workspace/${orgSlug}/schedules/${s.id}`}
                  >
                    {s.department.name}
                  </Link>
                </TableCell>
                <TableCell>
                  {String(s.year)}-{String(s.month).padStart(2, "0")}
                </TableCell>
                <TableCell>v{s.version}</TableCell>
                <TableCell>
                  <StatusBadge status={s.status} />
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </PageContainer>
  );
}
