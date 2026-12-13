import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { getTenantContext } from "@/lib/tenancy/server";
import { getOwnEmployeeRecord } from "@/modules/portal/service";

import { formatDay } from "../_workforce/format";

export const metadata: Metadata = { title: `My profile · ${appConfig.name}` };

const TYPE_LABEL: Record<string, string> = {
  FULL_TIME: "Full time",
  PART_TIME: "Part time",
  CONTRACT: "Contract",
  TEMPORARY: "Temporary",
};

export default async function MyProfilePage({ params }: PageProps<"/workspace/[orgSlug]/me">) {
  const ctx = await getTenantContext((await params).orgSlug);
  const base = `${appConfig.routes.workspace}/${ctx.organizationSlug}`;
  const record = await getOwnEmployeeRecord(getDb(), ctx);
  const crumbs = [{ label: ctx.organizationName, href: base }, { label: "My profile" }];

  if (!record) {
    return (
      <PageContainer width="narrow">
        <PageHeader title="My profile" breadcrumbs={crumbs} />
        <div className="rounded-2xl border border-dashed bg-card p-6 text-sm text-muted-foreground">
          No employee record is linked to your account yet. Ask an administrator to send you an invitation.
        </div>
      </PageContainer>
    );
  }

  const { employee, salary } = record;
  const primary = employee.departmentAssignments.find((a) => a.isPrimary);
  const name = [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(" ");

  return (
    <PageContainer>
      <PageHeader
        title={name}
        description="Your employee record. You can view it here; changes go through your administrator."
        breadcrumbs={crumbs}
      />
      {!employee.portalAccessEnabled ? (
        <div className="mb-4 rounded-2xl border border-dashed bg-card p-5 text-sm text-muted-foreground">
          Portal access is turned off for your account. Your administrator can turn it back on.
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          label="Working ID"
          value={<span className="font-mono text-2xl">{employee.employeeNumber}</span>}
        />
        <StatCard
          label="Department"
          value={<span className="text-2xl">{primary?.department.name ?? "None"}</span>}
          hint={primary?.department.code}
        />
        <StatCard
          label="Job type"
          value={<span className="text-2xl">{employee.jobType?.name ?? "None"}</span>}
          hint={TYPE_LABEL[employee.employmentType]}
        />
        {salary ? (
          <StatCard
            label="Base salary"
            value={
              <span className="text-2xl">
                {salary.baseAmount.toFixed(2)} {salary.currency}
              </span>
            }
          />
        ) : null}
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <div className="rounded-2xl border bg-card p-5 text-sm">
          <h2 className="mb-3 font-medium">Employment</h2>
          <dl className="grid grid-cols-2 gap-y-2">
            <dt className="text-muted-foreground">Status</dt>
            <dd>
              <StatusBadge status={employee.employmentStatus} />
            </dd>
            <dt className="text-muted-foreground">Hired</dt>
            <dd>{formatDay(employee.hireDate)}</dd>
          </dl>
        </div>
        <div className="rounded-2xl border bg-card p-5 text-sm">
          <h2 className="mb-3 font-medium">Contact</h2>
          <dl className="grid grid-cols-2 gap-y-2">
            <dt className="text-muted-foreground">Email</dt>
            <dd>{employee.email ?? "Not set"}</dd>
            <dt className="text-muted-foreground">Phone</dt>
            <dd>{employee.phone}</dd>
            <dt className="text-muted-foreground">Address</dt>
            <dd>{employee.address ?? "Not set"}</dd>
            <dt className="text-muted-foreground">Emergency contact</dt>
            <dd>
              {employee.emergencyContactName
                ? `${employee.emergencyContactName} (${employee.emergencyContactPhone ?? "no phone"})`
                : "Not set"}
            </dd>
          </dl>
        </div>
      </div>
    </PageContainer>
  );
}
