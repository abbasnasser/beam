import type { Metadata } from "next";
import Link from "next/link";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { StatusBadge } from "@/components/shared/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { getPayrollSettings, listPayrollRuns } from "@/modules/payroll/service";

import { createRunAction, savePayrollSettingsAction } from "../_payroll/actions";
import { formatMoney, formatPeriod } from "../_payroll/format";
import { ActionForm } from "../_workforce/action-form";

export const metadata: Metadata = { title: `Payroll · ${appConfig.name}` };

const MONTHS = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1),
  label: new Date(Date.UTC(2000, i, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" }),
}));
const yesNo = (value: boolean | undefined) => (value === undefined ? undefined : value ? "yes" : "no");

export default async function PayrollPage({ params }: PageProps<"/workspace/[orgSlug]/payroll">) {
  const { orgSlug } = await params;
  const ctx = await getTenantContext(orgSlug);
  const base = `/workspace/${ctx.organizationSlug}`;
  const crumbs = [{ label: ctx.organizationName, href: base }, { label: "Payroll" }];

  if (!hasTenantPermission(ctx, PERMISSIONS.PAYROLL_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Payroll" breadcrumbs={crumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const db = getDb();
  const [runs, settings] = await Promise.all([listPayrollRuns(db, ctx), getPayrollSettings(db, ctx)]);
  const canPrepare = hasTenantPermission(ctx, PERMISSIONS.PAYROLL_PREPARE);
  const canManageSettings = hasTenantPermission(ctx, PERMISSIONS.PAYROLL_MANAGE_SETTINGS);
  const now = new Date();

  return (
    <PageContainer>
      <PageHeader
        title="Payroll"
        description="One run per month, calculated from salaries, components and approved attendance."
        breadcrumbs={crumbs}
      />

      <div className="mb-6 overflow-x-auto rounded-2xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Month</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Employees</TableHead>
              <TableHead className="text-right">Net pay</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.map((run) => (
              <TableRow key={run.id}>
                <TableCell>
                  <Link className="font-medium hover:underline" href={`${base}/payroll/${run.id}`}>
                    {formatPeriod(run.periodYear, run.periodMonth)}
                  </Link>
                </TableCell>
                <TableCell>
                  <StatusBadge status={run.status} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {run.totals.reduce((total, row) => total + row.employees, 0)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {run.totals.length === 0
                    ? "—"
                    : run.totals.map((row) => (
                        <div key={row.currency}>{formatMoney(row.netPay, row.currency)}</div>
                      ))}
                </TableCell>
              </TableRow>
            ))}
            {runs.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                  {settings ? "No payroll runs yet." : "Set your pay rules below, then start the first run."}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        {canPrepare && settings ? (
          <ActionForm
            action={createRunAction.bind(null, ctx.organizationSlug)}
            title="New payroll run"
            description="Calculates everyone employed in the month. Nothing is final until a second person approves it."
            submitLabel="Calculate"
            fields={[
              {
                name: "month",
                label: "Month",
                kind: "select",
                required: true,
                defaultValue: String(now.getUTCMonth() + 1),
                options: MONTHS,
              },
              {
                name: "year",
                label: "Year",
                kind: "number",
                required: true,
                defaultValue: String(now.getUTCFullYear()),
              },
            ]}
          />
        ) : null}
        {canManageSettings || settings ? (
          <ActionForm
            // Remounted after a save, so the selects show the stored values.
            key={settings?.updatedAt.toISOString() ?? "new"}
            action={savePayrollSettingsAction.bind(null, ctx.organizationSlug)}
            title="Pay rules"
            description="These decide what people are paid, so none has a preset value. Tax and social security are not calculated; add them as deduction components."
            submitLabel="Save pay rules"
            disabled={!canManageSettings}
            fields={[
              {
                name: "overtimeMultiplier",
                label: "Overtime multiplier",
                required: true,
                defaultValue: settings?.overtimeMultiplier.toString(),
                hint: "Times the hourly rate, for example 1.5. Enter 0 if overtime is not paid.",
              },
              {
                name: "monthlyShortfallPolicy",
                label: "Monthly staff who miss work",
                kind: "select",
                required: true,
                defaultValue: settings?.monthlyShortfallPolicy,
                placeholder: "Choose a rule",
                options: [
                  { value: "PAY_FULL", label: "Pay the full salary" },
                  { value: "DEDUCT_ABSENCE", label: "Deduct missed shifts" },
                  { value: "DEDUCT_ABSENCE_AND_LATENESS", label: "Deduct missed shifts and lateness" },
                ],
              },
              {
                name: "approvedLeavePaid",
                label: "Is approved leave paid for monthly staff?",
                kind: "select",
                required: true,
                defaultValue: yesNo(settings?.approvedLeavePaid),
                placeholder: "Choose",
                options: [
                  { value: "yes", label: "Yes, the salary stays whole" },
                  { value: "no", label: "No, deduct each calendar day" },
                ],
              },
              {
                name: "prorateFixedComponents",
                label: "Prorate fixed components for part of a month?",
                kind: "select",
                required: true,
                defaultValue: yesNo(settings?.prorateFixedComponents),
                placeholder: "Choose",
                options: [
                  { value: "yes", label: "Yes, by calendar days" },
                  { value: "no", label: "No, apply the full amount" },
                ],
              },
            ]}
          />
        ) : null}
      </div>
    </PageContainer>
  );
}
