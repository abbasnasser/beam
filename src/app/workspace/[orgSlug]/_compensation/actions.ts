"use server";

import { revalidatePath } from "next/cache";

import { checkbox, formValues, runFormAction, type FormState } from "@/lib/actions/form-state";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import {
  assignCompensationComponent,
  createCompensationComponent,
  createCompensationRule,
  endCompensationAssignment,
  recordSalary,
  updateCompensationComponent,
  updateCompensationSettings,
} from "@/modules/compensation/service";

const base = (orgSlug: string) => `/workspace/${orgSlug}`;
const optional = (value: string | undefined) => (value ? value : undefined);

export async function recordSalaryAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Recording salary",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await recordSalary(
        getDb(),
        ctx,
        employeeId,
        {
          salaryType: values.salaryType,
          baseAmount: values.baseAmount,
          currency: values.currency,
          effectiveFrom: values.effectiveFrom,
        },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "Salary recorded.",
  );
}

export async function assignComponentAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Assigning component",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await assignCompensationComponent(
        getDb(),
        ctx,
        employeeId,
        {
          componentId: values.componentId,
          assignedValue: values.assignedValue,
          calculationMethodOverride: optional(values.calculationMethodOverride),
          effectiveFrom: values.effectiveFrom,
        },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "Component assigned.",
  );
}

export async function endAssignmentAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Ending assignment",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await endCompensationAssignment(
        getDb(),
        ctx,
        values.assignmentId ?? "",
        { effectiveUntil: values.effectiveUntil },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "Assignment ended.",
  );
}

export async function createComponentAction(
  orgSlug: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Creating component",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await createCompensationComponent(
        getDb(),
        ctx,
        {
          name: values.name,
          code: values.code,
          description: optional(values.description),
          componentType: values.componentType,
          calculationMethod: values.calculationMethod,
          defaultValue: values.defaultValue,
          currency: values.currency,
          taxable: checkbox(formData, "taxable"),
          allowMethodOverride: checkbox(formData, "allowMethodOverride"),
        },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/compensation`);
    },
    "Component created.",
  );
}

export async function updateComponentAction(
  orgSlug: string,
  componentId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Updating component",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await updateCompensationComponent(
        getDb(),
        ctx,
        componentId,
        {
          name: values.name,
          description: optional(values.description),
          defaultValue: values.defaultValue,
          taxable: checkbox(formData, "taxable"),
          allowMethodOverride: checkbox(formData, "allowMethodOverride"),
          status: values.status,
        },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/compensation`);
    },
    "Component updated.",
  );
}

export async function createRuleAction(
  orgSlug: string,
  componentId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Adding formula rule",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await createCompensationRule(
        getDb(),
        ctx,
        componentId,
        {
          name: values.name,
          formula: values.formula,
          conditions: parseConditions(values),
          roundingMode: values.roundingMode,
          roundingScale: values.roundingScale,
          priority: values.priority,
          effectiveFrom: values.effectiveFrom,
        },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/compensation`);
    },
    "Formula rule added.",
  );
}

/** One optional condition, from three fields (variable, operator, value). */
function parseConditions(values: Record<string, string>) {
  if (!values.conditionVariable) return [];
  return [
    {
      variable: values.conditionVariable,
      operator: values.conditionOperator || ">=",
      value: values.conditionValue ?? "0",
    },
  ];
}

export async function updateCompensationSettingsAction(
  orgSlug: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Updating compensation settings",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await updateCompensationSettings(
        getDb(),
        ctx,
        {
          availableCurrencies: values.availableCurrencies,
          enabledSalaryTypes: (values.enabledSalaryTypes ?? "")
            .split(",")
            .map((item) => item.trim().toUpperCase())
            .filter(Boolean),
          standardMonthlyHours: values.standardMonthlyHours,
          standardDailyHours: values.standardDailyHours,
        },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/compensation`);
    },
    "Compensation settings saved.",
  );
}
