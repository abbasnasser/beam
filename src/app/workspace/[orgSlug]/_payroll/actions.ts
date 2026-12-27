"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { formValues, runFormAction, type FormState } from "@/lib/actions/form-state";
import { getDb } from "@/lib/db";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import {
  addPayrollAdjustment,
  approvePayrollRun,
  createPayrollRun,
  excludeFromPayroll,
  includeInPayroll,
  recalculatePayrollRun,
  removePayrollAdjustment,
  returnPayrollRun,
  savePayrollSettings,
  submitPayrollRun,
} from "@/modules/payroll/service";

const base = (orgSlug: string) => `/workspace/${orgSlug}/payroll`;
/** Refreshes the run page and every employee page under it. */
const refreshRun = (orgSlug: string, runId: string) => revalidatePath(`${base(orgSlug)}/${runId}`, "layout");

export async function savePayrollSettingsAction(
  orgSlug: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Saving pay rules",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await savePayrollSettings(getDb(), ctx, formValues(formData), meta);
      revalidatePath(base(orgSlug));
    },
    "Pay rules saved. Recalculate open runs to use them.",
  );
}

export async function createRunAction(
  orgSlug: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  let runId = "";
  const state = await runFormAction(
    "Creating payroll run",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      runId = (await createPayrollRun(getDb(), ctx, formValues(formData), meta)).id;
      revalidatePath(base(orgSlug));
    },
    "Payroll run created.",
  );
  if (runId) redirect(`${base(orgSlug)}/${runId}`);
  return state;
}

export async function recalculateAction(
  orgSlug: string,
  runId: string,
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    "Recalculating payroll",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await recalculatePayrollRun(getDb(), ctx, runId, meta);
      refreshRun(orgSlug, runId);
    },
    "Recalculated.",
  );
}

export async function submitRunAction(
  orgSlug: string,
  runId: string,
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    "Submitting payroll",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await submitPayrollRun(getDb(), ctx, runId, meta);
      refreshRun(orgSlug, runId);
    },
    "Submitted for approval.",
  );
}

export async function approveRunAction(
  orgSlug: string,
  runId: string,
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    "Approving payroll",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await approvePayrollRun(getDb(), ctx, runId, meta);
      refreshRun(orgSlug, runId);
    },
    "Approved. The run is now locked.",
  );
}

export async function returnRunAction(
  orgSlug: string,
  runId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Returning payroll",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await returnPayrollRun(getDb(), ctx, runId, formValues(formData), meta);
      refreshRun(orgSlug, runId);
    },
    "Returned to the preparer.",
  );
}

export async function addAdjustmentAction(
  orgSlug: string,
  runId: string,
  itemId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Adding adjustment",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await addPayrollAdjustment(getDb(), ctx, runId, itemId, formValues(formData), meta);
      refreshRun(orgSlug, runId);
    },
    "Adjustment added.",
  );
}

export async function removeAdjustmentAction(
  orgSlug: string,
  runId: string,
  itemId: string,
  adjustmentId: string,
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    "Removing adjustment",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await removePayrollAdjustment(getDb(), ctx, runId, itemId, adjustmentId, meta);
      refreshRun(orgSlug, runId);
    },
    "Adjustment removed.",
  );
}

export async function excludeAction(
  orgSlug: string,
  runId: string,
  itemId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Excluding employee",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await excludeFromPayroll(getDb(), ctx, runId, itemId, formValues(formData), meta);
      refreshRun(orgSlug, runId);
    },
    "Excluded from this run.",
  );
}

export async function includeAction(
  orgSlug: string,
  runId: string,
  itemId: string,
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    "Including employee",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await includeInPayroll(getDb(), ctx, runId, itemId, meta);
      refreshRun(orgSlug, runId);
    },
    "Included in this run again.",
  );
}
