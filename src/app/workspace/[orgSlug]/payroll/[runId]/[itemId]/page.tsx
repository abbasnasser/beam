import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { StatCard } from "@/components/shared/stat-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { isAppError } from "@/lib/errors";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import type { PayIssue } from "@/modules/payroll/calculate";
import { blockingIssues, getPayrollItem } from "@/modules/payroll/service";

import {
  addAdjustmentAction,
  excludeAction,
  includeAction,
  removeAdjustmentAction,
} from "../../../_payroll/actions";
import { formatMinutes, formatMoney, formatPeriod } from "../../../_payroll/format";
import { ActionForm } from "../../../_workforce/action-form";

export const metadata: Metadata = { title: `Payroll entry · ${appConfig.name}` };

export default async function PayrollItemPage({
  params,
}: PageProps<"/workspace/[orgSlug]/payroll/[runId]/[itemId]">) {
  const { orgSlug, runId, itemId } = await params;
  const ctx = await getTenantContext(orgSlug);
  const base = `/workspace/${ctx.organizationSlug}/payroll`;
  const crumbs = [
    { label: ctx.organizationName, href: `/workspace/${ctx.organizationSlug}` },
    { label: "Payroll", href: base },
  ];
  if (!hasTenantPermission(ctx, PERMISSIONS.PAYROLL_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Payroll entry" breadcrumbs={crumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const item = await getPayrollItem(getDb(), ctx, runId, itemId).catch((error: unknown) => {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  });
  const { run, employee } = item;
  const name = `${employee.firstName} ${employee.lastName}`;
  const canEdit =
    (run.status === "DRAFT" || run.status === "RETURNED") &&
    hasTenantPermission(ctx, PERMISSIONS.PAYROLL_PREPARE);
  const excluded = item.excludedReason !== null;
  const blocking = blockingIssues(item);
  const warnings = (item.issues as unknown as PayIssue[]).filter((issue) => issue.severity === "WARNING");

  return (
    <PageContainer>
      <PageHeader
        title={name}
        description={`${employee.employeeNumber} · ${formatPeriod(run.periodYear, run.periodMonth)}`}
        breadcrumbs={[
          ...crumbs,
          { label: formatPeriod(run.periodYear, run.periodMonth), href: `${base}/${run.id}` },
          { label: name },
        ]}
      />
      {excluded ? (
        <div className="my-4 rounded-lg border p-3 text-sm">
          Excluded from this run: {item.excludedReason}
        </div>
      ) : null}
      {blocking.length + warnings.length > 0 ? (
        <ul className="my-4 flex flex-col gap-1 rounded-lg border p-3 text-sm">
          {blocking.map((issue) => (
            <li key={issue.code + issue.message} className="text-destructive">
              {issue.message}
            </li>
          ))}
          {warnings.map((issue) => (
            <li key={issue.code + issue.message} className="text-muted-foreground">
              {issue.message}
            </li>
          ))}
        </ul>
      ) : null}

      {item.currency ? (
        <div className="my-6 grid gap-4 sm:grid-cols-3">
          <StatCard
            label="Gross pay"
            value={<span className="text-2xl">{formatMoney(item.grossPay, item.currency)}</span>}
            hint={`${formatMinutes(item.workedMinutes)} worked, ${formatMinutes(item.overtimeMinutes)} overtime`}
          />
          <StatCard
            label="Deductions"
            value={<span className="text-2xl">{formatMoney(item.totalDeductions, item.currency)}</span>}
          />
          <StatCard
            label="Net pay"
            value={<span className="text-2xl">{formatMoney(item.netPay, item.currency)}</span>}
          />
        </div>
      ) : null}

      <div className="mb-6 overflow-x-auto rounded-2xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Item</TableHead>
              <TableHead>How it was calculated</TableHead>
              <TableHead className="text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {item.lines.map((line) => (
              <TableRow key={line.id}>
                <TableCell className="font-medium">{line.label}</TableCell>
                <TableCell className="whitespace-normal text-muted-foreground">{line.detail}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMoney(line.amount, null)}</TableCell>
              </TableRow>
            ))}
            {item.adjustments.map((adjustment) => (
              <TableRow key={adjustment.id}>
                <TableCell className="font-medium">Adjustment</TableCell>
                <TableCell className="whitespace-normal text-muted-foreground">{adjustment.reason}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatMoney(
                    adjustment.type === "DEDUCTION" ? adjustment.amount.negated() : adjustment.amount,
                    null,
                  )}
                </TableCell>
              </TableRow>
            ))}
            {item.lines.length + item.adjustments.length === 0 ? (
              <TableRow>
                <TableCell colSpan={3} className="py-8 text-center text-muted-foreground">
                  Nothing could be calculated.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>

      {canEdit ? (
        <section className="grid items-start gap-4 lg:grid-cols-2">
          <ActionForm
            action={addAdjustmentAction.bind(null, ctx.organizationSlug, run.id, item.id)}
            title="Add an adjustment"
            description="A one-off amount for this month. It is kept when the run is recalculated."
            submitLabel="Add adjustment"
            disabled={!item.currency}
            fields={[
              {
                name: "type",
                label: "Type",
                kind: "select",
                required: true,
                placeholder: "Choose",
                options: [
                  { value: "EARNING", label: "Add to pay" },
                  { value: "DEDUCTION", label: "Take from pay" },
                ],
              },
              {
                name: "amount",
                label: `Amount${item.currency ? ` (${item.currency})` : ""}`,
                required: true,
                placeholder: "0.00",
              },
              { name: "reason", label: "Reason", kind: "textarea", required: true, wide: true },
            ]}
          />
          {excluded ? (
            <ActionForm
              action={includeAction.bind(null, ctx.organizationSlug, run.id, item.id)}
              title="Include again"
              description="Pays this employee in this run."
              submitLabel="Include"
              variant="outline"
            />
          ) : (
            <ActionForm
              action={excludeAction.bind(null, ctx.organizationSlug, run.id, item.id)}
              title="Exclude from this run"
              description="They stay listed with the reason, but this run does not pay them."
              submitLabel="Exclude"
              variant="outline"
              fields={[{ name: "reason", label: "Reason", kind: "textarea", required: true, wide: true }]}
            />
          )}
          {item.adjustments.map((adjustment) => (
            <ActionForm
              key={adjustment.id}
              action={removeAdjustmentAction.bind(null, ctx.organizationSlug, run.id, item.id, adjustment.id)}
              title={`Remove adjustment of ${formatMoney(adjustment.amount, item.currency)}`}
              description={adjustment.reason}
              submitLabel="Remove"
              variant="outline"
            />
          ))}
        </section>
      ) : null}
    </PageContainer>
  );
}
