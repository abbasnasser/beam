"use server";

import { getServerEnv } from "@/config/env";
import { archiveEmployeeDocument, uploadEmployeeDocument } from "@/modules/documents/service";
import { createEmployeeInvitation } from "@/modules/invitations/service";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { getDb } from "@/lib/db";
import { checkbox, formValues, runFormAction, type FormState } from "@/lib/actions/form-state";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import {
  assignDepartmentManager,
  createDepartment,
  setDepartmentStatus,
  updateDepartment,
} from "@/modules/departments/service";
import { createJobType, setJobTypeStatus, updateJobType } from "@/modules/job-types/service";
import {
  addDepartmentAssignment,
  archiveEmployee,
  changeEmploymentStatus,
  changeJobType,
  createEmployee,
  linkEmployeeAccount,
  revokeEmployeeAccount,
  setEmployeePortalAccess,
  transferDepartment,
  updateContactInformation,
  updateEmployeeProfile,
  updateWorkforceSettings,
} from "@/modules/workforce/service";

const base = (orgSlug: string) => `/workspace/${orgSlug}`;

/** Empty select values mean "none" for optional references. */
const optional = (value: string | undefined) => (value ? value : undefined);

// ---------------------------------------------------------------------------
// Employees
// ---------------------------------------------------------------------------

export async function createEmployeeAction(
  orgSlug: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  let createdId: string | null = null;
  const result = await runFormAction(
    "Creating employee",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      const created = await createEmployee(
        getDb(),
        ctx,
        {
          ...values,
          employeeNumber: optional(values.employeeNumber),
          primaryDepartmentId: optional(values.primaryDepartmentId),
          jobTypeId: optional(values.jobTypeId),
          gender: optional(values.gender),
        },
        meta,
      );
      createdId = created.id;
      revalidatePath(`${base(orgSlug)}/employees`);
    },
    "Employee created.",
  );
  if (result.status === "saved" && createdId) redirect(`${base(orgSlug)}/employees/${createdId}`);
  return result;
}

export async function updateProfileAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Updating employee profile",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await updateEmployeeProfile(
        getDb(),
        ctx,
        employeeId,
        {
          ...values,
          gender: optional(values.gender),
          notes: optional(values.notes),
          middleName: optional(values.middleName),
        },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "Profile saved.",
  );
}

export async function updateContactAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Updating employee contact",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await updateContactInformation(
        getDb(),
        ctx,
        employeeId,
        {
          ...values,
          secondaryPhone: optional(values.secondaryPhone),
          address: optional(values.address),
          emergencyContactName: optional(values.emergencyContactName),
          emergencyContactPhone: optional(values.emergencyContactPhone),
          emergencyContactRelation: optional(values.emergencyContactRelation),
        },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "Contact details saved.",
  );
}

export async function changeStatusAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Changing employment status",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await changeEmploymentStatus(getDb(), ctx, employeeId, formValues(formData), meta);
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "Status updated.",
  );
}

export async function transferDepartmentAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Transferring employee",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await transferDepartment(getDb(), ctx, employeeId, formValues(formData), meta);
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "Transfer recorded.",
  );
}

export async function addDepartmentAssignmentAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Adding department assignment",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await addDepartmentAssignment(
        getDb(),
        ctx,
        employeeId,
        {
          departmentId: formData.get("departmentId"),
          startDate: formData.get("startDate"),
          isPrimary: checkbox(formData, "isPrimary"),
        },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "Department assigned.",
  );
}

export async function changeJobTypeAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Changing job type",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await changeJobType(
        getDb(),
        ctx,
        employeeId,
        { jobTypeId: optional(formValues(formData).jobTypeId) ?? null },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "Job type updated.",
  );
}

export async function linkAccountAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Linking employee account",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await linkEmployeeAccount(getDb(), ctx, employeeId, { userId: formData.get("userId") }, meta);
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "Account linked.",
  );
}

export async function setPortalAccessAction(
  orgSlug: string,
  employeeId: string,
  enabled: boolean,
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    "Changing portal access",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await setEmployeePortalAccess(getDb(), ctx, employeeId, { enabled }, meta);
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    enabled ? "Portal access enabled." : "Portal access disabled.",
  );
}

export async function revokeAccountAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    "Revoking employee account",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await revokeEmployeeAccount(getDb(), ctx, employeeId, meta);
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "Account access revoked.",
  );
}

export async function archiveEmployeeAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
): Promise<FormState> {
  const result = await runFormAction(
    "Archiving employee",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await archiveEmployee(getDb(), ctx, employeeId, meta);
      revalidatePath(`${base(orgSlug)}/employees`);
    },
    "Employee archived.",
  );
  if (result.status === "saved") redirect(`${base(orgSlug)}/employees?archived=true`);
  return result;
}

// ---------------------------------------------------------------------------
// Departments
// ---------------------------------------------------------------------------

export async function createDepartmentAction(
  orgSlug: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Creating department",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await createDepartment(
        getDb(),
        ctx,
        { ...formValues(formData), description: optional(formValues(formData).description) },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/departments`);
    },
    "Department created.",
  );
}

export async function updateDepartmentAction(
  orgSlug: string,
  departmentId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Updating department",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await updateDepartment(
        getDb(),
        ctx,
        departmentId,
        { name: values.name, description: optional(values.description) },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/departments/${departmentId}`);
    },
    "Department saved.",
  );
}

export async function setDepartmentStatusAction(
  orgSlug: string,
  departmentId: string,
  status: "ACTIVE" | "INACTIVE",
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    "Changing department status",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await setDepartmentStatus(getDb(), ctx, departmentId, { status }, meta);
      revalidatePath(`${base(orgSlug)}/departments`);
      revalidatePath(`${base(orgSlug)}/departments/${departmentId}`);
    },
    status === "ACTIVE" ? "Department activated." : "Department deactivated.",
  );
}

export async function assignManagerAction(
  orgSlug: string,
  departmentId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Assigning department manager",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await assignDepartmentManager(
        getDb(),
        ctx,
        departmentId,
        { managerEmployeeId: optional(formValues(formData).managerEmployeeId) ?? null },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/departments/${departmentId}`);
    },
    "Manager updated.",
  );
}

// ---------------------------------------------------------------------------
// Job types
// ---------------------------------------------------------------------------

export async function createJobTypeAction(
  orgSlug: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Creating job type",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await createJobType(getDb(), ctx, { ...values, description: optional(values.description) }, meta);
      revalidatePath(`${base(orgSlug)}/job-types`);
    },
    "Job type created.",
  );
}

export async function updateJobTypeAction(
  orgSlug: string,
  jobTypeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Updating job type",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await updateJobType(
        getDb(),
        ctx,
        jobTypeId,
        { ...values, description: optional(values.description) },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/job-types`);
    },
    "Job type saved.",
  );
}

export async function setJobTypeStatusAction(
  orgSlug: string,
  jobTypeId: string,
  status: "ACTIVE" | "INACTIVE",
  _previous: FormState,
): Promise<FormState> {
  return runFormAction(
    "Changing job type status",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await setJobTypeStatus(getDb(), ctx, jobTypeId, { status }, meta);
      revalidatePath(`${base(orgSlug)}/job-types`);
    },
    status === "ACTIVE" ? "Job type activated." : "Job type deactivated.",
  );
}

// ---------------------------------------------------------------------------
// Workforce settings
// ---------------------------------------------------------------------------

export async function updateWorkforceSettingsAction(
  orgSlug: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Updating workforce settings",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      await updateWorkforceSettings(
        getDb(),
        ctx,
        {
          multipleDepartmentAssignments: checkbox(formData, "multipleDepartmentAssignments"),
          employeeNumberPrefix: values.employeeNumberPrefix ?? "",
          employeeNumberDigits: values.employeeNumberDigits,
          defaultEmploymentType: values.defaultEmploymentType,
        },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/settings`);
    },
    "Workforce settings saved.",
  );
}

// ---------------------------------------------------------------------------
// Documents and invitations
// ---------------------------------------------------------------------------

export async function uploadDocumentAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Uploading file",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const values = formValues(formData);
      const file = formData.get("file");
      await uploadEmployeeDocument(
        getDb(),
        ctx,
        employeeId,
        { kind: values.kind, title: values.title, file },
        meta,
      );
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "File uploaded.",
  );
}

export async function archiveDocumentAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return runFormAction(
    "Archiving file",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      await archiveEmployeeDocument(getDb(), ctx, String(formData.get("documentId") ?? ""), meta);
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "File archived.",
  );
}

export async function createInvitationAction(
  orgSlug: string,
  employeeId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  let link = "";
  const result = await runFormAction(
    "Creating invitation",
    async (meta) => {
      const ctx = await requireApiTenantContext(orgSlug);
      const { token } = await createEmployeeInvitation(
        getDb(),
        ctx,
        employeeId,
        { email: formData.get("email") },
        meta,
      );
      link = `${getServerEnv().APP_URL}/invite/${token}`;
      revalidatePath(`${base(orgSlug)}/employees/${employeeId}`);
    },
    "Invitation created.",
  );
  if (result.status !== "saved") return result;
  return { ...result, message: `Send this one-time link to the employee. It expires in 7 days: ${link}` };
}
