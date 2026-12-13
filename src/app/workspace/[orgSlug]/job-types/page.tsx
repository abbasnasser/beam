import Link from "next/link";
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
import { listJobTypes } from "@/modules/job-types/service";

import { ActionForm, type FieldSpec } from "../_workforce/action-form";
import { createJobTypeAction } from "../_workforce/actions";
import { EMPLOYMENT_TYPE_OPTIONS } from "../_workforce/format";

export const metadata: Metadata = { title: "Job types" };

export default async function JobTypesPage({ params }: PageProps<"/workspace/[orgSlug]/job-types">) {
  const ctx = await getTenantContext((await params).orgSlug);
  const base = `${appConfig.routes.workspace}/${ctx.organizationSlug}`;
  const breadcrumbs = [{ label: ctx.organizationName, href: base }, { label: "Job types" }];

  if (!hasTenantPermission(ctx, PERMISSIONS.JOB_TYPES_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Job types" breadcrumbs={breadcrumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const list = await listJobTypes(getDb(), ctx, {});
  const fields: FieldSpec[] = [
    { name: "name", label: "Name", required: true, placeholder: "Registered nurse" },
    {
      name: "code",
      label: "Code",
      required: true,
      placeholder: "RN",
      hint: "Unique in this workspace. Cannot be changed later.",
    },
    {
      name: "defaultEmploymentType",
      label: "Default employment type",
      kind: "select",
      options: EMPLOYMENT_TYPE_OPTIONS,
      required: true,
      defaultValue: "FULL_TIME",
    },
    { name: "description", label: "Description", kind: "textarea", wide: true },
  ];

  return (
    <PageContainer>
      <PageHeader
        title="Job types"
        description="Define the job classifications your organization uses. Nothing is preset."
        breadcrumbs={breadcrumbs}
      />
      <div className="overflow-hidden rounded-2xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Code</TableHead>
              <TableHead>Default employment</TableHead>
              <TableHead>Employees</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                  No job types yet.
                </TableCell>
              </TableRow>
            ) : null}
            {list.items.map((jobType) => (
              <TableRow key={jobType.id}>
                <TableCell className="font-medium">
                  <Link href={`${base}/job-types/${jobType.id}`} className="hover:underline">
                    {jobType.name}
                  </Link>
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">{jobType.code}</TableCell>
                <TableCell className="text-muted-foreground">
                  {jobType.defaultEmploymentType.replace("_", "-").toLowerCase()}
                </TableCell>
                <TableCell className="tabular-nums">{jobType._count.employees}</TableCell>
                <TableCell>
                  <StatusBadge status={jobType.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {hasTenantPermission(ctx, PERMISSIONS.JOB_TYPES_MANAGE) ? (
        <div className="max-w-2xl">
          <ActionForm
            action={createJobTypeAction.bind(null, ctx.organizationSlug)}
            title="New job type"
            fields={fields}
            submitLabel="Create job type"
          />
        </div>
      ) : null}
    </PageContainer>
  );
}
