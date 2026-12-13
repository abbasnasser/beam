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
import { getReconciliationReview } from "@/modules/attendance/approval";
import { tenantDb } from "@/lib/tenancy";

import { ActionForm } from "../../_workforce/action-form";
import {
  approveAction,
  resolveDiscrepancyAction,
  returnAction,
  submitAction,
} from "../../_attendance/actions";

export const metadata: Metadata = { title: `Attendance review · ${appConfig.name}` };

const time = (d: Date | null) => (d ? d.toISOString().slice(11, 16) : "—");
const mins = (m: number | null) =>
  m === null || m === undefined ? "—" : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;

export default async function AttendanceReviewPage({
  params,
}: PageProps<"/workspace/[orgSlug]/attendance/[importId]">) {
  const { orgSlug, importId } = await params;
  const ctx = await getTenantContext(orgSlug);
  const base = `/workspace/${ctx.organizationSlug}/attendance`;
  const crumbs = [
    { label: ctx.organizationName, href: `/workspace/${ctx.organizationSlug}` },
    { label: "Attendance", href: base },
    { label: "Review" },
  ];
  if (!hasTenantPermission(ctx, PERMISSIONS.ATTENDANCE_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Attendance review" breadcrumbs={crumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const db = getDb();
  const imp = await tenantDb(db, ctx).attendanceImport.findFirst({
    where: { id: importId },
    include: { employee: { select: { firstName: true, lastName: true, employeeNumber: true } } },
  });
  if (!imp)
    return (
      <PageContainer>
        <PageHeader title="Attendance review" breadcrumbs={crumbs} />
        <AccessDenied />
      </PageContainer>
    );
  const reconciliation = await tenantDb(db, ctx).attendanceReconciliation.findFirst({
    where: { attendanceImportId: importId },
    orderBy: { createdAt: "desc" },
  });
  const review = reconciliation ? await getReconciliationReview(db, ctx, reconciliation.id) : null;
  const doc = await tenantDb(db, ctx).attendanceDocument.findFirst({
    where: { attendanceImportId: importId },
  });
  const canReview = hasTenantPermission(ctx, PERMISSIONS.ATTENDANCE_REVIEW);
  const canApprove = hasTenantPermission(ctx, PERMISSIONS.ATTENDANCE_APPROVE);
  const openDiscrepancies =
    review?.records.flatMap((r) => r.discrepancies.filter((d) => d.resolutionStatus === "OPEN")) ?? [];

  return (
    <PageContainer>
      <PageHeader
        title={`${imp.employee.firstName} ${imp.employee.lastName} · ${imp.periodYear}-${String(imp.periodMonth).padStart(2, "0")}`}
        description={
          doc ? `${doc.originalFileName} · ${doc.mimeType} · sha256 ${doc.checksum.slice(0, 12)}…` : undefined
        }
        breadcrumbs={crumbs}
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <StatusBadge status={imp.status} />
        {review?.reconciliation ? (
          <>
            <StatusBadge status={review.reconciliation.status} />
            <span className="text-sm text-muted-foreground">
              Schedule v{review.reconciliation.scheduleVersion}
              {review.reconciliation.schedulePublishedAt
                ? ` · published ${review.reconciliation.schedulePublishedAt.toISOString().slice(0, 10)}`
                : ""}
            </span>
          </>
        ) : null}
      </div>

      {!review ? (
        <p className="text-sm text-muted-foreground">
          No reconciliation yet. The analysis job has not completed, or no published schedule exists for this
          period.
        </p>
      ) : (
        <>
          {review.reconciliation.returnedReason ? (
            <div className="mb-4 rounded-lg border border-destructive/40 p-3 text-sm">
              Returned: {review.reconciliation.returnedReason}
            </div>
          ) : null}

          <section className="mb-6 overflow-x-auto rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Scheduled</TableHead>
                  <TableHead>Clock in</TableHead>
                  <TableHead>Clock out</TableHead>
                  <TableHead>Late</TableHead>
                  <TableHead>Early leave</TableHead>
                  <TableHead>Overtime</TableHead>
                  <TableHead>Findings</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {review.records.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{r.workDate.toISOString().slice(0, 10)}</TableCell>
                    <TableCell>{mins(r.scheduledMinutes)}</TableCell>
                    <TableCell>{time(r.clockIn)}</TableCell>
                    <TableCell>{time(r.clockOut)}</TableCell>
                    <TableCell>{mins(r.lateMinutes)}</TableCell>
                    <TableCell>{mins(r.earlyDepartureMinutes)}</TableCell>
                    <TableCell>{mins(r.overtimeCandidateMinutes)}</TableCell>
                    <TableCell className="max-w-xs whitespace-normal">
                      {r.discrepancies.length === 0
                        ? "—"
                        : r.discrepancies
                            .map(
                              (d) =>
                                `${d.type.replaceAll("_", " ").toLowerCase()} (${d.resolutionStatus.toLowerCase()})`,
                            )
                            .join("; ")}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>

          {openDiscrepancies.length > 0 && canReview ? (
            <section className="mb-6 grid gap-4 lg:grid-cols-2">
              {openDiscrepancies.map((d) => (
                <ActionForm
                  key={d.id}
                  action={resolveDiscrepancyAction.bind(null, orgSlug, importId, d.id)}
                  title={d.type.replaceAll("_", " ").toLowerCase()}
                  description={d.description}
                  submitLabel="Mark resolved"
                  variant="outline"
                  fields={[{ name: "notes", label: "Note (required)", kind: "textarea", required: true }]}
                />
              ))}
            </section>
          ) : null}

          <section className="flex flex-wrap gap-4">
            {canReview && ["IMPORTED", "UNDER_REVIEW", "RETURNED"].includes(review.reconciliation.status) ? (
              <div className="w-full max-w-md">
                <ActionForm
                  action={submitAction.bind(null, orgSlug, importId, review.reconciliation.id)}
                  title="Submit for approval"
                  description={
                    openDiscrepancies.length
                      ? `${openDiscrepancies.length} discrepancies still open.`
                      : "All discrepancies are resolved."
                  }
                  submitLabel="Submit"
                />
              </div>
            ) : null}
            {canApprove && review.reconciliation.status === "PENDING_APPROVAL" ? (
              <>
                <div className="w-full max-w-md">
                  <ActionForm
                    action={approveAction.bind(null, orgSlug, importId, review.reconciliation.id)}
                    title="Approve"
                    description="You cannot approve what you submitted."
                    submitLabel="Approve"
                  />
                </div>
                <div className="w-full max-w-md">
                  <ActionForm
                    action={returnAction.bind(null, orgSlug, importId, review.reconciliation.id)}
                    title="Return to clerk"
                    submitLabel="Return"
                    variant="outline"
                    fields={[
                      { name: "reason", label: "Reason (required)", kind: "textarea", required: true },
                    ]}
                  />
                </div>
              </>
            ) : null}
          </section>
        </>
      )}
    </PageContainer>
  );
}
