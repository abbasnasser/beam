import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { isAppError } from "@/lib/errors";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import type { PayIssue } from "@/modules/payroll/calculate";
import { blockingIssues, getPayrollRun } from "@/modules/payroll/service";

import {
  approveRunAction,
  recalculateAction,
  returnRunAction,
  submitRunAction,
} from "../../_payroll/actions";
import { formatMoney, formatPeriod } from "../../_payroll/format";
import { ActionForm } from "../../_workforce/action-form";

export const metadata: Metadata = { title: `Payroll run · ${appConfig.name}` };

export default async function PayrollRunPage({ params }: PageProps<"/workspace/[orgSlug]/payroll/[runId]">) {
  const { orgSlug, runId } = await params;
  const ctx = await getTenantContext(orgSlug);
  const base = `/workspace/${ctx.organizationSlug}/payroll`;
  const crumbs = [
    { label: ctx.organizationName, href: `/workspace/${ctx.organizationSlug}` },
    { label: "Payroll", href: base },
  ];
  if (!hasTenantPermission(ctx, PERMISSIONS.PAYROLL_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Payroll run" breadcrumbs={crumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const run = await getPayrollRun(getDb(), ctx, runId).catch((error: unknown) => {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  });
  const period = formatPeriod(run.periodYear, run.periodMonth);
  const editable = run.status === "DRAFT" || run.status === "RETURNED";
  const canPrepare = hasTenantPermission(ctx, PERMISSIONS.PAYROLL_PREPARE);
  const canApprove = hasTenantPermission(ctx, PERMISSIONS.PAYROLL_APPROVE);
  const canExport = hasTenantPermission(ctx, PERMISSIONS.PAYROLL_EXPORT);
  const blocked = run.items.filter((item) => blockingIssues(item).length > 0).length;
  const monthOver = Date.UTC(run.periodYear, run.periodMonth, 1) <= run.calculatedAt.getTime();

  return (
    <PageContainer>
      <PageHeader
        title={`Payroll · ${period}`}
        description={`Calculated ${run.calculatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`}
        breadcrumbs={[...crumbs, { label: period }]}
        actions={
          run.status === "APPROVED" && canExport ? (
            <a
              className={buttonVariants({ variant: "outline" })}
              href={`/api/workspaces/${ctx.organizationSlug}/payroll/runs/${run.id}/export`}
            >
              Download CSV
            </a>
          ) : null
        }
      />
      <div className="my-4 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <StatusBadge status={run.status} />
        {blocked > 0 ? (
          <span className="text-destructive">
            {blocked} {blocked === 1 ? "employee needs" : "employees need"} attention before this run can be
            submitted.
          </span>
        ) : null}
        {!monthOver ? <span>Calculated before the month ended, so later shifts are missing.</span> : null}
      </div>
      {run.status === "RETURNED" && run.returnedReason ? (
        <div className="mb-4 rounded-lg border border-destructive/40 p-3 text-sm">
          Returned: {run.returnedReason}
        </div>
      ) : null}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {run.totals.map((row) => (
          <StatCard
            key={row.currency}
            label={`Net pay, ${row.employees} ${row.employees === 1 ? "employee" : "employees"}`}
            value={<span className="text-2xl">{formatMoney(row.netPay, row.currency)}</span>}
            hint={`Gross ${formatMoney(row.grossPay, null)}, deductions ${formatMoney(row.totalDeductions, null)}`}
          />
        ))}
      </div>

      <div className="mb-6 overflow-x-auto rounded-2xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Employee</TableHead>
              <TableHead className="text-right">Gross</TableHead>
              <TableHead className="text-right">Deductions</TableHead>
              <TableHead className="text-right">Net pay</TableHead>
              <TableHead>To check</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {run.items.map((item) => {
              const blocking = blockingIssues(item);
              const warnings = (item.issues as unknown as PayIssue[]).filter((i) => i.severity === "WARNING");
              const excluded = item.excludedReason !== null;
              return (
                <TableRow key={item.id} className={excluded ? "text-muted-foreground" : undefined}>
                  <TableCell>
                    <Link className="font-medium hover:underline" href={`${base}/${run.id}/${item.id}`}>
                      {item.employee.firstName} {item.employee.lastName}
                    </Link>
                    <span className="ml-2 font-mono text-xs text-muted-foreground">
                      {item.employee.employeeNumber}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {excluded || !item.currency ? "—" : formatMoney(item.grossPay, null)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {excluded || !item.currency ? "—" : formatMoney(item.totalDeductions, null)}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {excluded || !item.currency ? "—" : formatMoney(item.netPay, item.currency)}
                  </TableCell>
                  <TableCell className="max-w-md whitespace-normal">
                    {excluded ? `Excluded: ${item.excludedReason}` : null}
                    {blocking.map((issue) => (
                      <p key={issue.code + issue.message} className="text-destructive">
                        {issue.message}
                      </p>
                    ))}
                    {excluded
                      ? null
                      : warnings.map((issue) => (
                          <p key={issue.code + issue.message} className="text-muted-foreground">
                            {issue.message}
                          </p>
                        ))}
                  </TableCell>
                </TableRow>
              );
            })}
            {run.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                  Nobody was employed in this month.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>

      <section className="grid items-start gap-4 lg:grid-cols-2">
        {canPrepare && editable ? (
          <>
            <ActionForm
              action={recalculateAction.bind(null, ctx.organizationSlug, run.id)}
              title="Recalculate"
              description="Reads salaries, attendance and pay rules again. Adjustments and exclusions are kept."
              submitLabel="Recalculate"
              variant="outline"
            />
            <ActionForm
              action={submitRunAction.bind(null, ctx.organizationSlug, run.id)}
              title="Submit for approval"
              description="A different person has to approve it."
              submitLabel="Submit"
              disabled={blocked > 0}
            />
          </>
        ) : null}
        {canApprove && run.status === "PENDING_APPROVAL" ? (
          <>
            <ActionForm
              action={approveRunAction.bind(null, ctx.organizationSlug, run.id)}
              title="Approve"
              description={
                run.submittedById === ctx.userId
                  ? "You submitted this run, so someone else has to approve it."
                  : "This locks the run. It cannot be changed afterwards."
              }
              submitLabel="Approve"
              disabled={run.submittedById === ctx.userId}
            />
            <ActionForm
              action={returnRunAction.bind(null, ctx.organizationSlug, run.id)}
              title="Return for changes"
              submitLabel="Return"
              variant="outline"
              fields={[{ name: "reason", label: "Reason", kind: "textarea", required: true, wide: true }]}
            />
          </>
        ) : null}
      </section>
    </PageContainer>
  );
}
