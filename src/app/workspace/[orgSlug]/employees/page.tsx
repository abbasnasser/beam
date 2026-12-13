import Link from "next/link";
import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { SegmentedControl, type SegmentedOption } from "@/components/shared/segmented-control";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { listDepartments } from "@/modules/departments/service";
import { listJobTypes } from "@/modules/job-types/service";
import { getWorkforceSummary, listEmployees } from "@/modules/workforce/service";

import { EMPLOYMENT_STATUS_LABEL, EMPLOYMENT_TYPE_LABEL, fullName, formatDay } from "../_workforce/format";

export const metadata: Metadata = { title: "Employees" };

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) || undefined;

export default async function EmployeesPage({
  params,
  searchParams,
}: PageProps<"/workspace/[orgSlug]/employees">) {
  const ctx = await getTenantContext((await params).orgSlug);
  const sp: Params = await searchParams;
  const base = `${appConfig.routes.workspace}/${ctx.organizationSlug}`;
  const breadcrumbs = [{ label: ctx.organizationName, href: base }, { label: "Employees" }];

  if (!hasTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Employees" breadcrumbs={breadcrumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const filters = {
    search: first(sp.q),
    departmentId: first(sp.department),
    jobTypeId: first(sp.jobType),
    employmentStatus: first(sp.status),
    archived: first(sp.archived) === "true" ? ("true" as const) : undefined,
    page: first(sp.page),
  };
  const db = getDb();
  const canSeeDepartments = hasTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_VIEW);
  const canSeeJobTypes = hasTenantPermission(ctx, PERMISSIONS.JOB_TYPES_VIEW);
  const [list, summary, departments, jobTypes] = await Promise.all([
    listEmployees(db, ctx, filters),
    getWorkforceSummary(db, ctx),
    canSeeDepartments ? listDepartments(db, ctx, { pageSize: 100 }) : null,
    canSeeJobTypes ? listJobTypes(db, ctx, { pageSize: 100 }) : null,
  ]);

  /** URL parameter names for each filter. */
  const urlParam = {
    search: "q",
    departmentId: "department",
    jobTypeId: "jobType",
    employmentStatus: "status",
    archived: "archived",
    page: "page",
  } as const;

  /** Builds a link that keeps the other filters and changes only the given ones. */
  const hrefWith = (changes: Partial<Record<keyof typeof urlParam, string | undefined>>) => {
    const merged: Record<keyof typeof urlParam, string | undefined> = { ...filters, ...changes };
    const query = new URLSearchParams();
    for (const key of Object.keys(urlParam) as (keyof typeof urlParam)[]) {
      const value = merged[key];
      if (value && !(key === "page" && value === "1")) query.set(urlParam[key], value);
    }
    const qs = query.toString();
    return `${base}/employees${qs ? `?${qs}` : ""}`;
  };

  const statusOptions: SegmentedOption[] = [
    {
      label: "All",
      href: hrefWith({ employmentStatus: undefined, page: undefined }),
      active: !filters.employmentStatus,
    },
    ...Object.entries(EMPLOYMENT_STATUS_LABEL).map(([value, label]) => ({
      label,
      href: hrefWith({ employmentStatus: value, page: undefined }),
      active: filters.employmentStatus === value,
    })),
  ];

  const totalPages = Math.max(1, Math.ceil(list.total / list.pageSize));
  const canCreate = hasTenantPermission(ctx, PERMISSIONS.EMPLOYEES_CREATE);

  return (
    <PageContainer>
      <PageHeader
        title="Employees"
        description="Employee records for this workspace. Login accounts are optional."
        breadcrumbs={breadcrumbs}
        actions={
          canCreate ? (
            <Link href={`${base}/employees/new`} className={buttonVariants()}>
              Add employee
            </Link>
          ) : null
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard label="Active employees" value={summary.active} hint="Current employment status: Active" />
        <StatCard label="On leave" value={summary.onLeave} hint="Currently on leave" />
        <StatCard
          label="Departments"
          value={departments ? departments.total : "—"}
          hint={canSeeDepartments ? "Active and inactive" : "Requires departments access"}
        />
      </div>

      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <SegmentedControl label="Filter by status" options={statusOptions} />
          <div className="flex flex-wrap gap-2 text-sm">
            <Link
              href={hrefWith({ archived: filters.archived ? undefined : "true", page: undefined })}
              className="rounded-full border px-3 py-1.5 text-muted-foreground hover:text-foreground"
            >
              {filters.archived ? "Show current employees" : "Show archived"}
            </Link>
          </div>
        </div>

        <form method="get" className="grid gap-3 md:grid-cols-[minmax(0,2fr)_repeat(2,minmax(0,1fr))_auto]">
          {filters.employmentStatus ? (
            <input type="hidden" name="status" value={filters.employmentStatus} />
          ) : null}
          {filters.archived ? <input type="hidden" name="archived" value="true" /> : null}
          <Input
            name="q"
            type="search"
            placeholder="Search name, working ID or email"
            defaultValue={filters.search ?? ""}
          />
          <select
            name="department"
            defaultValue={filters.departmentId ?? ""}
            disabled={!departments}
            className="h-9 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          >
            <option value="">All departments</option>
            {departments?.items.map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </select>
          <select
            name="jobType"
            defaultValue={filters.jobTypeId ?? ""}
            disabled={!jobTypes}
            className="h-9 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          >
            <option value="">All job types</option>
            {jobTypes?.items.map((jobType) => (
              <option key={jobType.id} value={jobType.id}>
                {jobType.name}
              </option>
            ))}
          </select>
          <Button type="submit" variant="outline">
            Apply
          </Button>
        </form>

        <div className="overflow-hidden rounded-2xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Working ID</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Job type</TableHead>
                <TableHead>Employment</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Hired</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
                    No employees match these filters.
                  </TableCell>
                </TableRow>
              ) : null}
              {list.items.map((employee) => {
                const primary = employee.departmentAssignments.find((assignment) => assignment.isPrimary);
                return (
                  <TableRow key={employee.id}>
                    <TableCell className="font-medium">
                      <Link href={`${base}/employees/${employee.id}`} className="hover:underline">
                        {fullName(employee)}
                      </Link>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {employee.employeeNumber}
                    </TableCell>
                    <TableCell>{primary?.department.name ?? "—"}</TableCell>
                    <TableCell>{employee.jobType?.name ?? "—"}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {EMPLOYMENT_TYPE_LABEL[employee.employmentType] ?? employee.employmentType}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={employee.archivedAt ? "ARCHIVED" : employee.employmentStatus} />
                    </TableCell>
                    <TableCell className="text-muted-foreground">{formatDay(employee.hireDate)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>
            {list.total} employee{list.total === 1 ? "" : "s"} · page {list.page} of {totalPages}
          </span>
          <div className="flex gap-2">
            {list.page > 1 ? (
              <Link
                className={buttonVariants({ variant: "outline", size: "sm" })}
                href={hrefWith({ page: String(list.page - 1) })}
              >
                Previous
              </Link>
            ) : null}
            {list.page < totalPages ? (
              <Link
                className={buttonVariants({ variant: "outline", size: "sm" })}
                href={hrefWith({ page: String(list.page + 1) })}
              >
                Next
              </Link>
            ) : null}
          </div>
        </div>
      </div>
    </PageContainer>
  );
}
