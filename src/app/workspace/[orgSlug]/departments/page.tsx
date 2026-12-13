import Link from "next/link";
import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { SegmentedControl, type SegmentedOption } from "@/components/shared/segmented-control";
import { StatusBadge } from "@/components/shared/status-badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { listDepartments } from "@/modules/departments/service";

import { ActionForm, type FieldSpec } from "../_workforce/action-form";
import { createDepartmentAction } from "../_workforce/actions";

export const metadata: Metadata = { title: "Departments" };

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) || undefined;

export default async function DepartmentsPage({
  params,
  searchParams,
}: PageProps<"/workspace/[orgSlug]/departments">) {
  const ctx = await getTenantContext((await params).orgSlug);
  const sp: Params = await searchParams;
  const base = `${appConfig.routes.workspace}/${ctx.organizationSlug}`;
  const breadcrumbs = [{ label: ctx.organizationName, href: base }, { label: "Departments" }];

  if (!hasTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Departments" breadcrumbs={breadcrumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const status =
    first(sp.status) === "ACTIVE" || first(sp.status) === "INACTIVE"
      ? (first(sp.status) as "ACTIVE" | "INACTIVE")
      : undefined;
  const search = first(sp.q);
  const list = await listDepartments(getDb(), ctx, { status, search });
  const hrefWith = (changes: { status?: string; q?: string }) => {
    const query = new URLSearchParams();
    const merged = { status, q: search, ...changes };
    if (merged.status) query.set("status", merged.status);
    if (merged.q) query.set("q", merged.q);
    const qs = query.toString();
    return `${base}/departments${qs ? `?${qs}` : ""}`;
  };
  const options: SegmentedOption[] = [
    { label: "All", href: hrefWith({ status: undefined }), active: !status },
    { label: "Active", href: hrefWith({ status: "ACTIVE" }), active: status === "ACTIVE" },
    { label: "Inactive", href: hrefWith({ status: "INACTIVE" }), active: status === "INACTIVE" },
  ];
  const canCreate = hasTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_CREATE);

  const createFields: FieldSpec[] = [
    { name: "name", label: "Name", required: true, placeholder: "Emergency department" },
    {
      name: "code",
      label: "Code",
      required: true,
      placeholder: "ER",
      hint: "Unique in this workspace. Cannot be changed later.",
    },
    { name: "description", label: "Description", kind: "textarea", wide: true },
  ];

  return (
    <PageContainer>
      <PageHeader
        title="Departments"
        description="Units that employees belong to. Codes are unique per workspace."
        breadcrumbs={breadcrumbs}
      />
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <SegmentedControl label="Filter by status" options={options} />
        <form method="get" className="flex gap-2">
          {status ? <input type="hidden" name="status" value={status} /> : null}
          <Input
            name="q"
            type="search"
            placeholder="Search name or code"
            defaultValue={search ?? ""}
            className="max-w-xs"
          />
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
      </div>
      <div className="overflow-hidden rounded-2xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Department</TableHead>
              <TableHead>Code</TableHead>
              <TableHead>Manager</TableHead>
              <TableHead>Employees</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                  No departments yet.
                </TableCell>
              </TableRow>
            ) : null}
            {list.items.map((department) => (
              <TableRow key={department.id}>
                <TableCell className="font-medium">
                  <Link href={`${base}/departments/${department.id}`} className="hover:underline">
                    {department.name}
                  </Link>
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">{department.code}</TableCell>
                <TableCell>
                  {department.manager
                    ? `${department.manager.firstName} ${department.manager.lastName}`
                    : "—"}
                </TableCell>
                <TableCell className="tabular-nums">{department._count.assignments}</TableCell>
                <TableCell>
                  <StatusBadge status={department.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {canCreate ? (
        <div className="max-w-2xl">
          <ActionForm
            action={createDepartmentAction.bind(null, ctx.organizationSlug)}
            title="New department"
            fields={createFields}
            submitLabel="Create department"
          />
        </div>
      ) : null}
    </PageContainer>
  );
}
