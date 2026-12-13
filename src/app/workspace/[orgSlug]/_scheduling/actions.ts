"use server";

import { revalidatePath } from "next/cache";

import { formValues, runFormAction, type FormState } from "@/lib/actions/form-state";
import { getDb } from "@/lib/db";
import { AppError } from "@/lib/errors/app-error";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import {
  addAssignment,
  approveSchedule,
  createSchedule,
  createLeaveRequest,
  createShiftTemplate,
  decideLeaveRequest,
  setEmployeeAvailability,
  createRevision,
  generateProposal,
  publishSchedule,
  removeAssignment,
  returnSchedule,
  setAssignmentLock,
  submitSchedule,
} from "@/modules/scheduling/service";

const base = (orgSlug: string) => `/workspace/${orgSlug}`;

export async function createScheduleAction(
  orgSlug: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Creating schedule",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await createSchedule(getDb(), ctx, formValues(formData), meta);
      revalidatePath(`${base(orgSlug)}/schedules`);
    },
    "Schedule created.",
  );
}

export async function createTemplateAction(
  orgSlug: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Creating shift template",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await createShiftTemplate(
        getDb(),
        ctx,
        {
          ...values,
          breakMinutes: values.breakMinutes || "0",
          paidBreakMinutes: values.paidBreakMinutes || "0",
          color: values.color || "#84cc16",
        },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/schedules/templates`);
    },
    "Shift template saved.",
  );
}

export async function addAssignmentAction(
  orgSlug: string,
  scheduleId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Adding shift",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await addAssignment(getDb(), ctx, scheduleId, formValues(formData), meta);
      revalidatePath(`${base(orgSlug)}/schedules/${scheduleId}`);
    },
    "Shift added.",
  );
}

export async function removeAssignmentAction(
  orgSlug: string,
  scheduleId: string,
  assignmentId: string,
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    "Removing shift",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await removeAssignment(getDb(), ctx, assignmentId, meta);
      revalidatePath(`${base(orgSlug)}/schedules/${scheduleId}`);
    },
    "Shift removed.",
  );
}

export async function toggleLockAction(
  orgSlug: string,
  scheduleId: string,
  assignmentId: string,
  locked: boolean,
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    locked ? "Locking shift" : "Unlocking shift",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await setAssignmentLock(getDb(), ctx, assignmentId, locked, meta);
      revalidatePath(`${base(orgSlug)}/schedules/${scheduleId}`);
    },
    locked ? "Shift locked." : "Shift unlocked.",
  );
}

export async function generateAction(
  orgSlug: string,
  scheduleId: string,
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    "Generating proposal",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const outcome = await generateProposal(getDb(), ctx, scheduleId, {}, { meta });
      revalidatePath(`${base(orgSlug)}/schedules/${scheduleId}`);
      if (outcome.infeasible)
        throw new AppError("CONFLICT", outcome.message ?? "No feasible roster with these rules.");
      if (outcome.proposal === null)
        throw new AppError("CONFLICT", outcome.message ?? "The proposal was not saved.");
    },
    "Proposal saved as a draft. Review it before submitting.",
  );
}

/** Workflow transitions share one shape: an optional comment, then a redirect-free revalidate. */
function transition(
  label: string,
  success: string,
  run: (
    orgSlug: string,
    scheduleId: string,
    comment: string | undefined,
    meta: Parameters<typeof submitSchedule>[4],
  ) => Promise<unknown>,
) {
  return async (
    orgSlug: string,
    scheduleId: string,
    _previous: FormState,
    formData: FormData,
  ): Promise<FormState> =>
    runFormAction(
      label,
      async (meta) => {
        const values = formValues(formData);
        await run(orgSlug, scheduleId, values.comment || undefined, meta);
        revalidatePath(`${base(orgSlug)}/schedules/${scheduleId}`);
        revalidatePath(`${base(orgSlug)}/schedules`);
      },
      success,
    );
}

export const submitScheduleAction = transition(
  "Submitting schedule",
  "Submitted for approval.",
  async (orgSlug, id, comment, meta) =>
    submitSchedule(getDb(), await requireApiTenantContext(orgSlug), id, { comment }, meta),
);

export const approveScheduleAction = transition(
  "Approving schedule",
  "Schedule approved.",
  async (orgSlug, id, comment, meta) =>
    approveSchedule(getDb(), await requireApiTenantContext(orgSlug), id, { comment }, meta),
);

export const returnScheduleAction = transition(
  "Returning schedule",
  "Schedule returned to the author.",
  async (orgSlug, id, comment, meta) =>
    returnSchedule(getDb(), await requireApiTenantContext(orgSlug), id, { comment }, meta),
);

export const publishScheduleAction = transition(
  "Publishing schedule",
  "Schedule published.",
  async (orgSlug, id, _comment, meta) =>
    publishSchedule(getDb(), await requireApiTenantContext(orgSlug), id, meta),
);

export const reviseScheduleAction = transition(
  "Creating revision",
  "Revision draft created.",
  async (orgSlug, id, comment, meta) =>
    createRevision(getDb(), await requireApiTenantContext(orgSlug), id, { comment }, meta),
);

export async function saveAvailabilityAction(
  orgSlug: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Saving availability",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      const { employeeId, ...rest } = values;
      await setEmployeeAvailability(
        getDb(),
        ctx,
        employeeId ?? "",
        {
          maxMonthlyHours: rest.maxMonthlyHours ? rest.maxMonthlyHours : null,
          contractualMonthlyHours: rest.contractualMonthlyHours ? rest.contractualMonthlyHours : null,
          minRestHours: rest.minRestHours || "11",
          maxConsecutiveDays: rest.maxConsecutiveDays || "6",
          preferredWeekdays: [],
          unavailableDates: (rest.unavailableDates ?? "").split(/[\s,]+/).filter(Boolean),
          preferredShiftTypes: [],
        },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/schedules/people`);
    },
    "Availability saved.",
  );
}

export async function createLeaveAction(
  orgSlug: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Recording leave",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const { employeeId, ...rest } = formValues(formData);
      await createLeaveRequest(getDb(), ctx, employeeId ?? "", rest, meta);
      revalidatePath(`${base(orgSlug)}/schedules/people`);
    },
    "Leave request recorded.",
  );
}

export async function decideLeaveAction(
  orgSlug: string,
  leaveId: string,
  decision: "APPROVED" | "REJECTED",
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    decision === "APPROVED" ? "Approving leave" : "Rejecting leave",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await decideLeaveRequest(getDb(), ctx, leaveId, decision, meta);
      revalidatePath(`${base(orgSlug)}/schedules/people`);
    },
    decision === "APPROVED" ? "Leave approved." : "Leave rejected.",
  );
}
