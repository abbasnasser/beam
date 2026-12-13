import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { getJobType } from "@/modules/job-types/service";

import { ActionForm } from "../../_workforce/action-form";
import { setJobTypeStatusAction, updateJobTypeAction } from "../../_workforce/actions";
import { EMPLOYMENT_TYPE_OPTIONS } from "../../_workforce/format";

export const metadata: Metadata = { title: "Job type" };

export default async function JobTypePage({
  params,
}: PageProps<"/workspace/[orgSlug]/job-types/[jobTypeId]">) {
  const { orgSlug, jobTypeId } = await params;
  const ctx = await getTenantContext(orgSlug);
  const base = `${appConfig.routes.workspace}/${ctx.organizationSlug}`;
  const crumbs = [
    { label: ctx.organizationName, href: base },
    { label: "Job types", href: `${base}/job-types` },
  ];

  if (!hasTenantPermission(ctx, PERMISSIONS.JOB_TYPES_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Job type" breadcrumbs={crumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const jobType = await getJobType(getDb(), ctx, jobTypeId);
  const canManage = hasTenantPermission(ctx, PERMISSIONS.JOB_TYPES_MANAGE);
  const isActive = jobType.status === "ACTIVE";

  return (
    <PageContainer>
      <PageHeader
        title={jobType.name}
        description={`Code ${jobType.code}`}
        breadcrumbs={[...crumbs, { label: jobType.name }]}
        actions={<StatusBadge status={jobType.status} />}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard label="Employees" value={jobType._count.employees} hint="Not archived" />
        <StatCard
          label="Default employment type"
          value={
            <span className="text-2xl">
              {EMPLOYMENT_TYPE_OPTIONS.find((o) => o.value === jobType.defaultEmploymentType)?.label}
            </span>
          }
          hint="Used as a suggestion only. Existing employees keep their own settings."
        />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <ActionForm
          action={updateJobTypeAction.bind(null, ctx.organizationSlug, jobType.id)}
          title="Details"
          description="Changing the default never overwrites an employee's own configuration."
          disabled={!canManage}
          submitLabel="Save job type"
          fields={[
            { name: "name", label: "Name", required: true, defaultValue: jobType.name },
            {
              name: "defaultEmploymentType",
              label: "Default employment type",
              kind: "select",
              options: EMPLOYMENT_TYPE_OPTIONS,
              required: true,
              defaultValue: jobType.defaultEmploymentType,
            },
            {
              name: "description",
              label: "Description",
              kind: "textarea",
              wide: true,
              defaultValue: jobType.description ?? "",
            },
          ]}
        />
        {canManage ? (
          <ActionForm
            action={setJobTypeStatusAction.bind(
              null,
              ctx.organizationSlug,
              jobType.id,
              isActive ? "INACTIVE" : "ACTIVE",
            )}
            title={isActive ? "Deactivate job type" : "Activate job type"}
            description={
              isActive
                ? "Inactive job types cannot be assigned to new employees. Existing employees keep theirs."
                : "Makes this job type available for assignment again."
            }
            submitLabel={isActive ? "Deactivate" : "Activate"}
            variant={isActive ? "destructive" : "outline"}
          />
        ) : null}
      </div>
    </PageContainer>
  );
}
