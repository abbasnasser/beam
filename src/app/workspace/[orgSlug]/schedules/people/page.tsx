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
import { listEmployees } from "@/modules/workforce/service";
import { listLeaveRequests } from "@/modules/scheduling/service";

import { ActionForm } from "../../_workforce/action-form";
import { createLeaveAction, decideLeaveAction, saveAvailabilityAction } from "../../_scheduling/actions";

export const metadata: Metadata = { title: `Leave & availability · ${appConfig.name}` };

export default async function PeoplePage({ params }: PageProps<"/workspace/[orgSlug]/schedules/people">) {
  const { orgSlug } = await params;
  const ctx = await getTenantContext(orgSlug);
  const crumbs = [
    { label: ctx.organizationName, href: `/workspace/${ctx.organizationSlug}` },
    { label: "Schedules", href: `/workspace/${ctx.organizationSlug}/schedules` },
    { label: "Leave & availability" },
  ];

  if (!hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Leave & availability" breadcrumbs={crumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const db = getDb();
  const canSeeEmployees = hasTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW);
  const [leave, employees] = await Promise.all([
    listLeaveRequests(db, ctx),
    canSeeEmployees ? listEmployees(db, ctx, { pageSize: 100 }) : Promise.resolve({ items: [] }),
  ]);
  const options = employees.items.map((e) => ({
    value: e.id,
    label: `${e.firstName} ${e.lastName} (${e.employeeNumber})`,
  }));
  const canLeave = hasTenantPermission(ctx, PERMISSIONS.LEAVE_MANAGE);
  const canAvailability = hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_MANAGE_AVAILABILITY);

  return (
    <PageContainer>
      <PageHeader
        title="Leave & availability"
        description="Only approved leave blocks scheduling. Unavailable dates are blocked for that employee."
        breadcrumbs={crumbs}
      />
      <div className="mb-8 grid gap-6 lg:grid-cols-2">
        {canLeave ? (
          <>
            <ActionForm
              action={createLeaveAction.bind(null, orgSlug)}
              title="Record leave request"
              submitLabel="Record request"
              fields={[
                { name: "employeeId", label: "Employee", kind: "select", required: true, options },
                { name: "startDate", label: "From", kind: "date", required: true },
                { name: "endDate", label: "To (inclusive)", kind: "date", required: true },
                { name: "reason", label: "Reason", kind: "text" },
              ]}
            />
          </>
        ) : null}
        {canAvailability ? (
          <ActionForm
            action={saveAvailabilityAction.bind(null, orgSlug)}
            title="Employee availability"
            description="Limits apply to scheduling only. Leave blank for no monthly maximum."
            submitLabel="Save availability"
            fields={[
              { name: "employeeId", label: "Employee", kind: "select", required: true, options },
              { name: "maxMonthlyHours", label: "Max hours per month", kind: "number" },
              { name: "contractualMonthlyHours", label: "Contracted hours per month", kind: "number" },
              { name: "minRestHours", label: "Minimum rest (hours)", kind: "number", defaultValue: "11" },
              {
                name: "maxConsecutiveDays",
                label: "Max consecutive days",
                kind: "number",
                defaultValue: "6",
              },
              {
                name: "unavailableDates",
                label: "Unavailable dates",
                kind: "textarea",
                wide: true,
                hint: "YYYY-MM-DD, separated by commas or spaces",
              },
            ]}
          />
        ) : null}
      </div>

      <h2 className="mb-3 text-lg font-medium">Leave requests</h2>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Employee</TableHead>
            <TableHead>Dates</TableHead>
            <TableHead>Reason</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Decision</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {leave.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5} className="text-muted-foreground">
                No leave requests.
              </TableCell>
            </TableRow>
          ) : (
            leave.map((l) => (
              <TableRow key={l.id}>
                <TableCell>
                  {l.employee.firstName} {l.employee.lastName}
                </TableCell>
                <TableCell>
                  {l.startDate.toISOString().slice(0, 10)} → {l.endDate.toISOString().slice(0, 10)}
                </TableCell>
                <TableCell>{l.reason ?? "—"}</TableCell>
                <TableCell>
                  <StatusBadge status={l.status} />
                </TableCell>
                <TableCell>
                  {l.status === "PENDING" && canLeave ? (
                    <div className="flex gap-2">
                      <ActionForm
                        action={decideLeaveAction.bind(null, orgSlug, l.id, "APPROVED")}
                        submitLabel="Approve"
                      />
                      <ActionForm
                        action={decideLeaveAction.bind(null, orgSlug, l.id, "REJECTED")}
                        submitLabel="Reject"
                        variant="outline"
                      />
                    </div>
                  ) : null}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </PageContainer>
  );
}
