import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { listDepartments } from "@/modules/departments/service";
import { listJobTypes } from "@/modules/job-types/service";

import type { FieldSpec } from "../../_workforce/action-form";
import { EmployeeWizard, type WizardStep } from "../../_workforce/employee-wizard";
import { createEmployeeAction } from "../../_workforce/actions";
import { EMPLOYMENT_TYPE_OPTIONS, GENDER_OPTIONS } from "../../_workforce/format";

export const metadata: Metadata = { title: "Add employee" };

const PERSONAL_FIELDS = [
  "firstName",
  "middleName",
  "lastName",
  "dateOfBirth",
  "gender",
  "phone",
  "secondaryPhone",
  "email",
  "address",
  "emergencyContactName",
  "emergencyContactPhone",
  "emergencyContactRelation",
];
const EMPLOYMENT_FIELDS = [
  "employeeNumber",
  "hireDate",
  "employmentType",
  "primaryDepartmentId",
  "jobTypeId",
  "notes",
];

export default async function NewEmployeePage({ params }: PageProps<"/workspace/[orgSlug]/employees/new">) {
  const ctx = await getTenantContext((await params).orgSlug);
  const base = `${appConfig.routes.workspace}/${ctx.organizationSlug}`;
  const breadcrumbs = [
    { label: ctx.organizationName, href: base },
    { label: "Employees", href: `${base}/employees` },
    { label: "Add employee" },
  ];

  if (!hasTenantPermission(ctx, PERMISSIONS.EMPLOYEES_CREATE)) {
    return (
      <PageContainer width="narrow">
        <PageHeader title="Add employee" breadcrumbs={breadcrumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const db = getDb();
  const [departments, jobTypes] = await Promise.all([
    hasTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_VIEW)
      ? listDepartments(db, ctx, { status: "ACTIVE", pageSize: 100 })
      : null,
    hasTenantPermission(ctx, PERMISSIONS.JOB_TYPES_VIEW)
      ? listJobTypes(db, ctx, { status: "ACTIVE", pageSize: 100 })
      : null,
  ]);

  const fields: FieldSpec[] = [
    { name: "firstName", label: "First name", required: true },
    { name: "middleName", label: "Middle name" },
    { name: "lastName", label: "Last name", required: true },
    { name: "dateOfBirth", label: "Date of birth", kind: "date", required: true },
    { name: "gender", label: "Gender", kind: "select", options: GENDER_OPTIONS },
    { name: "phone", label: "Phone", kind: "tel", required: true, placeholder: "+961 70 123456" },
    { name: "secondaryPhone", label: "Secondary phone", kind: "tel" },
    { name: "email", label: "Email", kind: "email", required: true },
    { name: "address", label: "Address", wide: true },
    { name: "emergencyContactName", label: "Emergency contact name" },
    { name: "emergencyContactPhone", label: "Emergency contact phone", kind: "tel" },
    { name: "emergencyContactRelation", label: "Relationship" },
    {
      name: "employeeNumber",
      label: "Working ID",
      hint: "Leave empty to generate the next ID for this workspace.",
    },
    { name: "hireDate", label: "Hire date", kind: "date", required: true },
    {
      name: "employmentType",
      label: "Employment type",
      kind: "select",
      options: EMPLOYMENT_TYPE_OPTIONS,
      required: true,
      defaultValue: "FULL_TIME",
    },
    {
      name: "primaryDepartmentId",
      label: "Primary department",
      kind: "select",
      options: departments?.items.map((d) => ({ value: d.id, label: `${d.name} (${d.code})` })) ?? [],
      placeholder: departments ? "No department yet" : "Requires departments access",
    },
    {
      name: "jobTypeId",
      label: "Job type",
      kind: "select",
      options: jobTypes?.items.map((j) => ({ value: j.id, label: j.name })) ?? [],
      placeholder: jobTypes ? "No job type yet" : "Requires job types access",
    },
    { name: "notes", label: "Notes", kind: "textarea", wide: true },
  ];

  const pick = (names: string[]): FieldSpec[] =>
    names.map((name) => fields.find((f) => f.name === name)).filter((f): f is FieldSpec => Boolean(f));
  const steps: WizardStep[] = [
    {
      title: "Personal",
      description: "Name, date of birth and contact details.",
      fields: pick(PERSONAL_FIELDS),
    },
    {
      title: "Employment",
      description: "Working ID, hire date, department and job type.",
      fields: pick(EMPLOYMENT_FIELDS),
    },
    { title: "Review", description: "Confirm and save.", fields: [] },
  ];

  return (
    <PageContainer width="narrow">
      <PageHeader
        title="Add employee"
        description="Personal, contact and employment details. A login account can be linked later."
        breadcrumbs={breadcrumbs}
      />
      <EmployeeWizard
        action={createEmployeeAction.bind(null, ctx.organizationSlug)}
        steps={steps}
        submitLabel="Save employee"
        footerNote="The employee is saved without a login account."
      />
    </PageContainer>
  );
}
