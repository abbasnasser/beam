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
import { listEmployees } from "@/modules/workforce/service";
import { listAttendanceImports } from "@/modules/attendance/service";

import { ActionForm } from "../_workforce/action-form";
import { uploadAttendanceAction } from "../_attendance/actions";

export const metadata: Metadata = { title: `Attendance · ${appConfig.name}` };

const MONTHS = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1),
  label: new Date(Date.UTC(2000, i, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" }),
}));

export default async function AttendancePage({ params }: PageProps<"/workspace/[orgSlug]/attendance">) {
  const { orgSlug } = await params;
  const ctx = await getTenantContext(orgSlug);
  const crumbs = [
    { label: ctx.organizationName, href: `/workspace/${ctx.organizationSlug}` },
    { label: "Attendance" },
  ];

  if (!hasTenantPermission(ctx, PERMISSIONS.ATTENDANCE_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Attendance" breadcrumbs={crumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const db = getDb();
  const imports = await listAttendanceImports(db, ctx);
  const canUpload = hasTenantPermission(ctx, PERMISSIONS.ATTENDANCE_UPLOAD);
  const canSeeEmployees = hasTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW);
  const employees = canSeeEmployees ? await listEmployees(db, ctx, { pageSize: 100 }) : { items: [] };
  const now = new Date();

  return (
    <PageContainer>
      <PageHeader
        title="Attendance"
        description="Upload a monthly attendance sheet. It is compared with the published schedule and goes to review before payroll can use it."
        breadcrumbs={crumbs}
      />
      {canUpload ? (
        <div className="mb-8 max-w-2xl">
          <ActionForm
            action={uploadAttendanceAction.bind(null, orgSlug)}
            title="Upload attendance sheet"
            description="JPG, PNG or CSV, up to 10 MB. PDF and Excel are not supported yet."
            submitLabel="Upload"
            fields={[
              {
                name: "employeeId",
                label: "Employee",
                kind: "select",
                required: true,
                options: employees.items.map((e) => ({
                  value: e.id,
                  label: `${e.firstName} ${e.lastName} (${e.employeeNumber})`,
                })),
              },
              {
                name: "periodYear",
                label: "Year",
                kind: "number",
                required: true,
                defaultValue: String(now.getUTCFullYear()),
              },
              {
                name: "periodMonth",
                label: "Month",
                kind: "select",
                required: true,
                defaultValue: String(now.getUTCMonth() + 1),
                options: MONTHS,
              },
              {
                name: "file",
                label: "Attendance file",
                kind: "file",
                accept: ".jpg,.jpeg,.png,.csv,image/jpeg,image/png,text/csv",
                required: true,
              },
            ]}
          />
        </div>
      ) : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Employee</TableHead>
            <TableHead>Period</TableHead>
            <TableHead>Import</TableHead>
            <TableHead>Review</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {imports.length === 0 ? (
            <TableRow>
              <TableCell colSpan={4} className="text-muted-foreground">
                No attendance imports yet.
              </TableCell>
            </TableRow>
          ) : (
            imports.map((i) => (
              <TableRow key={i.id}>
                <TableCell>
                  <Link
                    className="font-medium hover:underline"
                    href={`/workspace/${orgSlug}/attendance/${i.id}`}
                  >
                    {i.employee.firstName} {i.employee.lastName}
                  </Link>
                </TableCell>
                <TableCell>
                  {i.periodYear}-{String(i.periodMonth).padStart(2, "0")}
                </TableCell>
                <TableCell>
                  <StatusBadge status={i.status} />
                </TableCell>
                <TableCell>
                  {i.reconciliations[0] ? <StatusBadge status={i.reconciliations[0].status} /> : "—"}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </PageContainer>
  );
}
