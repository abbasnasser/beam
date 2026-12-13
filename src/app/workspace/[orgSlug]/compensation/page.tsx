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
import { getCompensationSettings, listCompensationComponents } from "@/modules/compensation/service";

import { ActionForm } from "../_workforce/action-form";
import {
  createComponentAction,
  createRuleAction,
  updateCompensationSettingsAction,
  updateComponentAction,
} from "../_compensation/actions";

export const metadata: Metadata = { title: `Compensation · ${appConfig.name}` };

const CALCULATION_OPTIONS = [
  { value: "FIXED_AMOUNT", label: "Fixed amount" },
  { value: "PER_HOUR", label: "Per hour" },
  { value: "PER_DAY", label: "Per day" },
  { value: "PERCENTAGE", label: "Percentage of salary" },
  { value: "MULTIPLIER", label: "Multiplier of salary" },
  { value: "FORMULA", label: "Formula" },
];

export default async function CompensationPage({ params }: PageProps<"/workspace/[orgSlug]/compensation">) {
  const { orgSlug } = await params;
  const ctx = await getTenantContext(orgSlug);
  const base = `/workspace/${ctx.organizationSlug}`;
  const crumbs = [{ label: ctx.organizationName, href: base }, { label: "Compensation" }];

  if (!hasTenantPermission(ctx, PERMISSIONS.COMPENSATION_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Compensation" breadcrumbs={crumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const db = getDb();
  const [components, settings] = await Promise.all([
    listCompensationComponents(db, ctx),
    getCompensationSettings(db, ctx),
  ]);
  const canCreate = hasTenantPermission(ctx, PERMISSIONS.COMPENSATION_CREATE);
  const canUpdate = hasTenantPermission(ctx, PERMISSIONS.COMPENSATION_UPDATE);
  const canRules = hasTenantPermission(ctx, PERMISSIONS.COMPENSATION_MANAGE_RULES);
  const canSettings = hasTenantPermission(ctx, PERMISSIONS.SETTINGS_UPDATE);
  const currencyOptions = settings.availableCurrencies.map((c) => ({ value: c, label: c }));

  return (
    <PageContainer>
      <PageHeader
        title="Compensation"
        description="Allowance and deduction components, formula rules and compensation defaults. Amounts appear on employee records only for people with compensation access."
        breadcrumbs={crumbs}
      />

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="overflow-hidden rounded-2xl border bg-card xl:col-span-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Component</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Method</TableHead>
                <TableHead>Default</TableHead>
                <TableHead>Override</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {components.map((component) => (
                <TableRow key={component.id}>
                  <TableCell>
                    <span className="font-medium">{component.name}</span>
                    <span className="ml-2 font-mono text-xs text-muted-foreground">{component.code}</span>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {component.componentType === "ALLOWANCE" ? "Allowance" : "Deduction"}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {CALCULATION_OPTIONS.find((o) => o.value === component.calculationMethod)?.label}
                  </TableCell>
                  <TableCell>
                    {component.defaultValue.toFixed(2)} {component.currency}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {component.allowMethodOverride ? "Allowed" : "Not allowed"}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={component.status} />
                  </TableCell>
                </TableRow>
              ))}
              {components.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                    No components yet. Add an allowance or deduction below.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </div>

        {canCreate ? (
          <ActionForm
            action={createComponentAction.bind(null, ctx.organizationSlug)}
            title="New component"
            description="The code is fixed after creation. Formula components take their rules below."
            submitLabel="Create component"
            fields={[
              { name: "name", label: "Name", required: true, placeholder: "Night allowance" },
              { name: "code", label: "Code", required: true, placeholder: "NIGHT" },
              {
                name: "componentType",
                label: "Type",
                kind: "select",
                required: true,
                defaultValue: "ALLOWANCE",
                options: [
                  { value: "ALLOWANCE", label: "Allowance" },
                  { value: "DEDUCTION", label: "Deduction" },
                ],
              },
              {
                name: "calculationMethod",
                label: "Calculation",
                kind: "select",
                required: true,
                defaultValue: "FIXED_AMOUNT",
                options: CALCULATION_OPTIONS,
              },
              {
                name: "defaultValue",
                label: "Default value",
                kind: "number",
                required: true,
                hint: "Amount, hourly/daily rate, or percent.",
              },
              {
                name: "currency",
                label: "Currency",
                kind: "select",
                required: true,
                defaultValue: settings.availableCurrencies[0],
                options: currencyOptions,
              },
              { name: "description", label: "Description", kind: "textarea", wide: true },
              {
                name: "allowMethodOverride",
                label: "Allow employees to override the calculation method",
                kind: "checkbox",
              },
              { name: "taxable", label: "Taxable", kind: "checkbox" },
            ]}
            disabled={!canCreate}
          />
        ) : null}

        {canUpdate ? (
          <div className="flex flex-col gap-4">
            {components.map((component) => (
              <ActionForm
                key={component.id}
                action={updateComponentAction.bind(null, ctx.organizationSlug, component.id)}
                title={`Edit ${component.name}`}
                description={`${component.code} · ${CALCULATION_OPTIONS.find((o) => o.value === component.calculationMethod)?.label}. Code and method are fixed.`}
                submitLabel="Save component"
                fields={[
                  { name: "name", label: "Name", required: true, defaultValue: component.name },
                  {
                    name: "defaultValue",
                    label: "Default value",
                    kind: "number",
                    required: true,
                    defaultValue: component.defaultValue.toString(),
                  },
                  {
                    name: "status",
                    label: "Status",
                    kind: "select",
                    required: true,
                    defaultValue: component.status,
                    options: [
                      { value: "ACTIVE", label: "Active" },
                      { value: "INACTIVE", label: "Inactive" },
                    ],
                  },
                  {
                    name: "allowMethodOverride",
                    label: "Allow method override",
                    kind: "checkbox",
                    defaultValue: component.allowMethodOverride && component.calculationMethod !== "FORMULA",
                  },
                ]}
              />
            ))}
          </div>
        ) : null}

        {canRules
          ? components
              .filter((component) => component.calculationMethod === "FORMULA")
              .map((component) => (
                <ActionForm
                  key={`rule-${component.id}`}
                  action={createRuleAction.bind(null, ctx.organizationSlug, component.id)}
                  title={`Formula rule · ${component.name}`}
                  description={`${component.rules.length} rule${component.rules.length === 1 ? "" : "s"}. The lowest priority number that matches wins. Variables: base_amount, hourly_rate, daily_rate, hours, overtime_hours, days, value. Functions: min, max.`}
                  submitLabel="Add rule"
                  fields={[
                    { name: "name", label: "Rule name", required: true, placeholder: "Standard rate" },
                    {
                      name: "formula",
                      label: "Formula",
                      required: true,
                      placeholder: "base_amount * 0.1",
                      wide: true,
                    },
                    {
                      name: "priority",
                      label: "Priority",
                      kind: "number",
                      defaultValue: "100",
                      hint: "Lower runs first.",
                    },
                    { name: "roundingScale", label: "Decimal places", kind: "number", defaultValue: "2" },
                    {
                      name: "roundingMode",
                      label: "Rounding",
                      kind: "select",
                      defaultValue: "HALF_UP",
                      options: [
                        { value: "HALF_UP", label: "Round half up" },
                        { value: "DOWN", label: "Round down" },
                        { value: "UP", label: "Round up" },
                      ],
                    },
                    { name: "effectiveFrom", label: "Effective from", kind: "date", required: true },
                    {
                      name: "conditionVariable",
                      label: "Condition: variable",
                      placeholder: "base_amount",
                      hint: "Optional.",
                    },
                    {
                      name: "conditionOperator",
                      label: "Condition: operator",
                      kind: "select",
                      defaultValue: ">=",
                      options: [
                        { value: ">", label: ">" },
                        { value: ">=", label: ">=" },
                        { value: "<", label: "<" },
                        { value: "<=", label: "<=" },
                        { value: "==", label: "=" },
                      ],
                    },
                    { name: "conditionValue", label: "Condition: value", kind: "number" },
                  ]}
                />
              ))
          : null}

        {canSettings ? (
          <ActionForm
            action={updateCompensationSettingsAction.bind(null, ctx.organizationSlug)}
            title="Compensation defaults"
            description="Changing these affects new salaries only. Existing salary history is never rewritten."
            submitLabel="Save defaults"
            fields={[
              {
                name: "availableCurrencies",
                label: "Currencies",
                required: true,
                defaultValue: settings.availableCurrencies.join(", "),
                hint: "Comma-separated, such as USD, EUR.",
              },
              {
                name: "enabledSalaryTypes",
                label: "Salary types",
                required: true,
                defaultValue: settings.enabledSalaryTypes.join(", "),
                hint: "MONTHLY, HOURLY, DAILY, CUSTOM",
              },
              {
                name: "standardMonthlyHours",
                label: "Standard monthly hours",
                kind: "number",
                required: true,
                defaultValue: settings.standardMonthlyHours.toString(),
              },
              {
                name: "standardDailyHours",
                label: "Standard daily hours",
                kind: "number",
                required: true,
                defaultValue: settings.standardDailyHours.toString(),
              },
            ]}
          />
        ) : null}
      </div>
    </PageContainer>
  );
}
