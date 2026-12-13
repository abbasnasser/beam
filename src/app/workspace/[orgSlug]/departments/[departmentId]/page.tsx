import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { getDepartment, listDepartmentEmployees } from "@/modules/departments/service";
import { listEmployees } from "@/modules/workforce/service";

import { ActionForm } from "../../_workforce/action-form";
import {
  assignManagerAction,
  setDepartmentStatusAction,
  updateDepartmentAction,
} from "../../_workforce/actions";
import { formatDay, fullName } from "../../_workforce/format";

export const metadata: Metadata = { title: "Department" };

export default async function DepartmentPage({
  params,
}: PageProps<"/workspace/[orgSlug]/departments/[departmentId]">) {
  const { orgSlug, departmentId } = await params;
  const ctx = await getTenantContext(orgSlug);
  const base = `${appConfig.routes.workspace}/${ctx.organizationSlug}`;
  const crumbs = [
    { label: ctx.organizationName, href: base },
    { label: "Departments", href: `${base}/departments` },
  ];

  if (!hasTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Department" breadcrumbs={crumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const db = getDb();
  const department = await getDepartment(db, ctx, departmentId);
  const canUpdate = hasTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_UPDATE);
  const canManage = hasTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_MANAGE);
  const [members, employees] = await Promise.all([
    listDepartmentEmployees(db, ctx, departmentId),
    hasTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW) ? listEmployees(db, ctx, { pageSize: 100 }) : null,
  ]);
  const isActive = department.status === "ACTIVE";

  return (
    <PageContainer>
      <PageHeader
        title={department.name}
        description={`Code ${department.code}`}
        breadcrumbs={[...crumbs, { label: department.name }]}
        actions={<StatusBadge status={department.status} />}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard label="Employees" value={department._count.assignments} hint="Current assignments" />
        <StatCard
          label="Manager"
          value={
            <span className="text-2xl">{department.manager ? fullName(department.manager) : "None"}</span>
          }
          hint="Assigned on this page"
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <ActionForm
          action={updateDepartmentAction.bind(null, ctx.organizationSlug, department.id)}
          title="Details"
          description="The code is fixed after creation."
          disabled={!canUpdate}
          submitLabel="Save details"
          fields={[
            { name: "name", label: "Name", required: true, defaultValue: department.name },
            {
              name: "description",
              label: "Description",
              kind: "textarea",
              wide: true,
              defaultValue: department.description ?? "",
            },
          ]}
        />
        <div className="flex flex-col gap-4">
          {canManage ? (
            <ActionForm
              action={assignManagerAction.bind(null, ctx.organizationSlug, department.id)}
              title="Manager"
              description="Only active employees can manage a department."
              submitLabel="Save manager"
              fields={[
                {
                  name: "managerEmployeeId",
                  label: "Manager",
                  kind: "select",
                  defaultValue: department.managerEmployeeId ?? "",
                  options:
                    employees?.items
                      .filter((e) => !e.archivedAt)
                      .map((e) => ({ value: e.id, label: `${fullName(e)} (${e.employeeNumber})` })) ?? [],
                  placeholder: "No manager",
                  wide: true,
                },
              ]}
            />
          ) : null}
          {canManage ? (
            <ActionForm
              action={setDepartmentStatusAction.bind(
                null,
                ctx.organizationSlug,
                department.id,
                isActive ? "INACTIVE" : "ACTIVE",
              )}
              title={isActive ? "Deactivate department" : "Activate department"}
              description={
                isActive
                  ? "Inactive departments cannot receive new assignments. Existing records are kept."
                  : "Makes the department available for assignments again."
              }
              submitLabel={isActive ? "Deactivate" : "Activate"}
              variant={isActive ? "destructive" : "outline"}
            />
          ) : null}
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Employee</TableHead>
              <TableHead>Working ID</TableHead>
              <TableHead>Primary</TableHead>
              <TableHead>Since</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                  No employees in this department.
                </TableCell>
              </TableRow>
            ) : null}
            {members.map((assignment) => (
              <TableRow key={assignment.employee.id}>
                <TableCell className="font-medium">{fullName(assignment.employee)}</TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {assignment.employee.employeeNumber}
                </TableCell>
                <TableCell>{assignment.isPrimary ? "Yes" : "No"}</TableCell>
                <TableCell className="text-muted-foreground">{formatDay(assignment.startDate)}</TableCell>
                <TableCell>
                  <StatusBadge status={assignment.employee.employmentStatus} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </PageContainer>
  );
}
