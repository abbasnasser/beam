"use server";

import { revalidatePath } from "next/cache";

import { formValues, runFormAction, type FormState } from "@/lib/actions/form-state";
import { getDb } from "@/lib/db";
import { AppError } from "@/lib/errors/app-error";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import {
  approveReconciliation,
  resolveDiscrepancy,
  returnReconciliation,
  submitReconciliation,
} from "@/modules/attendance/approval";
import { uploadAttendanceDocument } from "@/modules/attendance/service";

const base = (orgSlug: string) => `/workspace/${orgSlug}/attendance`;

export async function uploadAttendanceAction(
  orgSlug: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Uploading attendance",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      const file = formData.get("file");
      if (!(file instanceof File) || file.size === 0)
        throw new AppError("VALIDATION_ERROR", "Choose a file to upload.");
      const bytes = Buffer.from(await file.arrayBuffer());
      await uploadAttendanceDocument(
        getDb(),
        ctx,
        {
          employeeId: values.employeeId ?? "",
          periodYear: Number(values.periodYear),
          periodMonth: Number(values.periodMonth),
          fileName: file.name,
          bytes,
          declaredMime: file.type || undefined,
        },
        meta,
      );
      revalidatePath(base(orgSlug));
    },
    "Uploaded. Analysis runs in the background.",
  );
}

export async function resolveDiscrepancyAction(
  orgSlug: string,
  importId: string,
  discrepancyId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Resolving discrepancy",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await resolveDiscrepancy(
        getDb(),
        ctx,
        discrepancyId,
        { notes: formValues(formData).notes ?? "" },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/${importId}`);
    },
    "Discrepancy resolved.",
  );
}

export async function submitAction(
  orgSlug: string,
  importId: string,
  reconciliationId: string,
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    "Submitting",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await submitReconciliation(getDb(), ctx, reconciliationId, meta);
      revalidatePath(`${base(orgSlug)}/${importId}`);
    },
    "Submitted for approval.",
  );
}

export async function approveAction(
  orgSlug: string,
  importId: string,
  reconciliationId: string,
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    "Approving",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await approveReconciliation(getDb(), ctx, reconciliationId, meta);
      revalidatePath(`${base(orgSlug)}/${importId}`);
    },
    "Approved. Payroll can now read these records.",
  );
}

export async function returnAction(
  orgSlug: string,
  importId: string,
  reconciliationId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Returning",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await returnReconciliation(
        getDb(),
        ctx,
        reconciliationId,
        { reason: formValues(formData).reason ?? "" },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/${importId}`);
    },
    "Returned to the clerk.",
  );
}
