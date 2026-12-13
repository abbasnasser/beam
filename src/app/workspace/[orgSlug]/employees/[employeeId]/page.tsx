import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { SegmentedControl, type SegmentedOption } from "@/components/shared/segmented-control";
import { StatusBadge } from "@/components/shared/status-badge";
import { StatCard } from "@/components/shared/stat-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { listDepartments } from "@/modules/departments/service";
import { listJobTypes } from "@/modules/job-types/service";
import { listMembers } from "@/modules/identity/service";
import { getEmployee, getWorkforceSettings, listEmployeeHistory } from "@/modules/workforce/service";
import {
  getCompensationSettings,
  getEmployeeCompensation,
  listCompensationComponents,
} from "@/modules/compensation/service";
import { assignComponentAction, endAssignmentAction, recordSalaryAction } from "../../_compensation/actions";
import {
  archiveDocumentAction,
  createInvitationAction,
  uploadDocumentAction,
} from "../../_workforce/actions";
import { getCurrentPhoto, listEmployeeDocuments } from "@/modules/documents/service";

import { ActionForm } from "../../_workforce/action-form";
import {
  addDepartmentAssignmentAction,
  archiveEmployeeAction,
  changeJobTypeAction,
  changeStatusAction,
  linkAccountAction,
  revokeAccountAction,
  setPortalAccessAction,
  transferDepartmentAction,
  updateContactAction,
  updateProfileAction,
} from "../../_workforce/actions";
import {
  EMPLOYMENT_STATUS_LABEL,
  EMPLOYMENT_STATUS_OPTIONS,
  EMPLOYMENT_TYPE_LABEL,
  EMPLOYMENT_TYPE_OPTIONS,
  GENDER_OPTIONS,
  formatDay,
  fullName,
  toInputDate,
} from "../../_workforce/format";

export const metadata: Metadata = { title: "Employee" };

const SALARY_TYPE_LABEL: Record<string, string> = {
  MONTHLY: "Monthly",
  HOURLY: "Hourly",
  DAILY: "Daily",
  CUSTOM: "Custom",
};

const CALCULATION_METHOD_OPTIONS = [
  { value: "FIXED_AMOUNT", label: "Fixed amount" },
  { value: "PER_HOUR", label: "Per hour" },
  { value: "PER_DAY", label: "Per day" },
  { value: "PERCENTAGE", label: "Percentage of salary" },
  { value: "MULTIPLIER", label: "Multiplier of salary" },
];

const TABS = [
  "overview",
  "personal",
  "employment",
  "departments",
  "account",
  "history",
  "compensation",
  "documents",
] as const;
type Tab = (typeof TABS)[number];

const TAB_LABEL: Record<Tab, string> = {
  overview: "Overview",
  personal: "Personal information",
  employment: "Employment",
  departments: "Department assignments",
  account: "Account & permissions",
  history: "Employment history",
  compensation: "Compensation",
  documents: "Documents",
};

const EVENT_LABEL: Record<string, string> = {
  CREATED: "Employee created",
  PROFILE_UPDATED: "Profile updated",
  CONTACT_UPDATED: "Contact updated",
  STATUS_CHANGED: "Status changed",
  DEPARTMENT_ASSIGNED: "Department assigned",
  DEPARTMENT_TRANSFERRED: "Department transferred",
  JOB_TYPE_CHANGED: "Job type changed",
  ACCOUNT_LINKED: "Account linked",
  PORTAL_ACCESS_CHANGED: "Portal access changed",
  ACCOUNT_REVOKED: "Account access revoked",
  ARCHIVED: "Archived",
};

const today = () => new Date().toISOString().slice(0, 10);

export default async function EmployeePage({
  params,
  searchParams,
}: PageProps<"/workspace/[orgSlug]/employees/[employeeId]">) {
  const { orgSlug, employeeId } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(orgSlug);
  const base = `${appConfig.routes.workspace}/${ctx.organizationSlug}`;
  const requested = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const tab: Tab = (TABS as readonly string[]).includes(requested ?? "") ? (requested as Tab) : "overview";

  if (!hasTenantPermission(ctx, PERMISSIONS.EMPLOYEES_VIEW)) {
    return (
      <PageContainer>
        <PageHeader
          title="Employee"
          breadcrumbs={[{ label: ctx.organizationName, href: base }, { label: "Employees" }]}
        />
        <AccessDenied />
      </PageContainer>
    );
  }

  const db = getDb();
  const employee = await getEmployee(db, ctx, employeeId);
  const canUpdate = hasTenantPermission(ctx, PERMISSIONS.EMPLOYEES_UPDATE);
  const canArchive = hasTenantPermission(ctx, PERMISSIONS.EMPLOYEES_ARCHIVE);
  const canManageAccounts = hasTenantPermission(ctx, PERMISSIONS.EMPLOYEE_ACCOUNTS_MANAGE);
  const canSeeDepartments = hasTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_VIEW);
  const canSeeJobTypes = hasTenantPermission(ctx, PERMISSIONS.JOB_TYPES_VIEW);
  const canSeeMembers = hasTenantPermission(ctx, PERMISSIONS.MEMBERS_READ);

  const [departments, jobTypes, members, settings, history] = await Promise.all([
    canSeeDepartments ? listDepartments(db, ctx, { status: "ACTIVE", pageSize: 100 }) : null,
    canSeeJobTypes ? listJobTypes(db, ctx, { status: "ACTIVE", pageSize: 100 }) : null,
    canSeeMembers && canManageAccounts ? listMembers(db, ctx) : null,
    getWorkforceSettings(db, ctx),
    tab === "history" ? listEmployeeHistory(db, ctx, employeeId) : Promise.resolve([]),
  ]);

  const canViewCompensation = hasTenantPermission(ctx, PERMISSIONS.COMPENSATION_VIEW);
  const canCreateCompensation = hasTenantPermission(ctx, PERMISSIONS.COMPENSATION_CREATE);
  const canUpdateCompensation = hasTenantPermission(ctx, PERMISSIONS.COMPENSATION_UPDATE);
  const canViewCompensationHistory = hasTenantPermission(ctx, PERMISSIONS.COMPENSATION_VIEW_HISTORY);
  const compensation = canViewCompensation ? await getEmployeeCompensation(db, ctx, employeeId) : null;
  const compensationComponents = canViewCompensation ? await listCompensationComponents(db, ctx) : [];
  const compensationSettings = canViewCompensation ? await getCompensationSettings(db, ctx) : null;

  const photo = await getCurrentPhoto(db, ctx, employeeId);
  const documents = tab === "documents" ? await listEmployeeDocuments(db, ctx, employeeId) : [];

  const name = fullName(employee);
  const archived = Boolean(employee.archivedAt);
  const primary = employee.departmentAssignments.find((a) => a.isPrimary && !a.endDate);
  const openAssignments = employee.departmentAssignments.filter((a) => !a.endDate);
  const crumbs = [
    { label: ctx.organizationName, href: base },
    { label: "Employees", href: `${base}/employees` },
    { label: name },
  ];

  const tabOptions: SegmentedOption[] = TABS.map((value) => ({
    label: TAB_LABEL[value],
    href: `${base}/employees/${employee.id}?tab=${value}`,
    active: tab === value,
  }));

  return (
    <PageContainer>
      <PageHeader
        title={name}
        description={`Working ID ${employee.employeeNumber}${archived ? " · Archived" : ""}`}
        breadcrumbs={crumbs}
        actions={<StatusBadge status={archived ? "ARCHIVED" : employee.employmentStatus} />}
      />

      <SegmentedControl label="Employee sections" options={tabOptions} />

      {tab === "overview" ? (
        <div className="flex flex-col gap-4">
          {photo ? (
            // Plain <img>: the photo route needs the session cookie, which the image optimizer cannot send.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`${base}/employees/${employee.id}/documents/${photo.id}`}
              alt={`Photo of ${name}`}
              className="size-24 rounded-2xl border object-cover"
            />
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <StatCard
              label="Working ID"
              value={<span className="font-mono text-2xl">{employee.employeeNumber}</span>}
            />
            <StatCard
              label="Current department"
              value={<span className="text-2xl">{primary?.department.name ?? "None"}</span>}
              hint={primary ? primary.department.code : undefined}
            />
            <StatCard
              label="Job type"
              value={<span className="text-2xl">{employee.jobType?.name ?? "None"}</span>}
              hint={EMPLOYMENT_TYPE_LABEL[employee.employmentType]}
            />
            <StatCard
              label="Employment status"
              value={<span className="text-2xl">{EMPLOYMENT_STATUS_LABEL[employee.employmentStatus]}</span>}
              hint={`Hired ${formatDay(employee.hireDate)}`}
            />
            <StatCard
              label="Base salary"
              value={
                canViewCompensation ? (
                  <span className="text-2xl">
                    {compensation?.current
                      ? `${compensation.current.baseAmount.toFixed(2)} ${compensation.current.currency}`
                      : "Not set"}
                  </span>
                ) : (
                  <span className="text-2xl">Restricted</span>
                )
              }
              hint={
                canViewCompensation
                  ? compensation?.current
                    ? `Since ${formatDay(compensation.current.effectiveFrom)}`
                    : "No salary recorded yet"
                  : "Requires compensation access"
              }
            />
            <StatCard
              label="Account status"
              value={
                <span className="text-2xl">
                  {employee.membership
                    ? employee.portalAccessEnabled
                      ? "Portal on"
                      : "Portal off"
                    : "No account"}
                </span>
              }
              hint={employee.membership ? employee.membership.user.email : "Optional login link"}
            />
          </div>
          {canArchive && !archived ? (
            <ActionForm
              action={archiveEmployeeAction.bind(null, ctx.organizationSlug, employee.id)}
              title="Archive employee"
              description="Records and history are kept. The employee leaves current lists, closes open department assignments, and loses any login link."
              submitLabel="Archive employee"
              variant="destructive"
            />
          ) : null}
        </div>
      ) : null}

      {tab === "personal" ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <ActionForm
            action={updateProfileAction.bind(null, ctx.organizationSlug, employee.id)}
            title="Profile"
            description="Name, date of birth and employment basics."
            disabled={!canUpdate || archived}
            submitLabel="Save profile"
            fields={[
              { name: "firstName", label: "First name", required: true, defaultValue: employee.firstName },
              { name: "middleName", label: "Middle name", defaultValue: employee.middleName ?? "" },
              { name: "lastName", label: "Last name", required: true, defaultValue: employee.lastName },
              {
                name: "dateOfBirth",
                label: "Date of birth",
                kind: "date",
                required: true,
                defaultValue: toInputDate(employee.dateOfBirth),
              },
              {
                name: "gender",
                label: "Gender",
                kind: "select",
                options: GENDER_OPTIONS,
                defaultValue: employee.gender ?? "",
              },
              {
                name: "hireDate",
                label: "Hire date",
                kind: "date",
                required: true,
                defaultValue: toInputDate(employee.hireDate),
              },
              {
                name: "employmentType",
                label: "Employment type",
                kind: "select",
                options: EMPLOYMENT_TYPE_OPTIONS,
                required: true,
                defaultValue: employee.employmentType,
              },
              {
                name: "notes",
                label: "Notes",
                kind: "textarea",
                wide: true,
                defaultValue: employee.notes ?? "",
              },
            ]}
          />
          <ActionForm
            action={updateContactAction.bind(null, ctx.organizationSlug, employee.id)}
            title="Contact information"
            description="Used for HR correspondence and emergencies."
            disabled={!canUpdate || archived}
            submitLabel="Save contact"
            fields={[
              { name: "phone", label: "Phone", kind: "tel", required: true, defaultValue: employee.phone },
              {
                name: "secondaryPhone",
                label: "Secondary phone",
                kind: "tel",
                defaultValue: employee.secondaryPhone ?? "",
              },
              { name: "email", label: "Email", kind: "email", required: true, defaultValue: employee.email },
              { name: "address", label: "Address", wide: true, defaultValue: employee.address ?? "" },
              {
                name: "emergencyContactName",
                label: "Emergency contact",
                defaultValue: employee.emergencyContactName ?? "",
              },
              {
                name: "emergencyContactPhone",
                label: "Emergency phone",
                kind: "tel",
                defaultValue: employee.emergencyContactPhone ?? "",
              },
              {
                name: "emergencyContactRelation",
                label: "Relationship",
                defaultValue: employee.emergencyContactRelation ?? "",
              },
            ]}
          />
        </div>
      ) : null}

      {tab === "employment" ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <ActionForm
            action={changeStatusAction.bind(null, ctx.organizationSlug, employee.id)}
            title="Change employment status"
            description={`Current status: ${EMPLOYMENT_STATUS_LABEL[employee.employmentStatus]}. Dates must not be before the hire date.`}
            disabled={!canUpdate || archived}
            submitLabel="Update status"
            fields={[
              {
                name: "status",
                label: "New status",
                kind: "select",
                options: EMPLOYMENT_STATUS_OPTIONS,
                required: true,
                defaultValue: employee.employmentStatus,
              },
              {
                name: "effectiveDate",
                label: "Effective date",
                kind: "date",
                required: true,
                defaultValue: today(),
                hint: "For termination, this is the termination date.",
              },
            ]}
          />
          <ActionForm
            action={changeJobTypeAction.bind(null, ctx.organizationSlug, employee.id)}
            title="Job type"
            description="Changing the job type never changes this employee's own pay or employment type."
            disabled={!canUpdate || archived || !canSeeJobTypes}
            submitLabel="Save job type"
            fields={[
              {
                name: "jobTypeId",
                label: "Job type",
                kind: "select",
                defaultValue: employee.jobType?.id ?? "",
                options: jobTypes?.items.map((j) => ({ value: j.id, label: j.name })) ?? [],
                placeholder: canSeeJobTypes ? "No job type" : "Requires job types access",
              },
            ]}
          />
          <div className="rounded-2xl border bg-card p-5 text-sm">
            <h2 className="mb-3 font-medium">Dates</h2>
            <dl className="grid grid-cols-2 gap-y-2">
              <dt className="text-muted-foreground">Hire date</dt>
              <dd>{formatDay(employee.hireDate)}</dd>
              <dt className="text-muted-foreground">Termination date</dt>
              <dd>{formatDay(employee.terminationDate)}</dd>
            </dl>
          </div>
        </div>
      ) : null}

      {tab === "departments" ? (
        <div className="flex flex-col gap-4">
          <div className="overflow-hidden rounded-2xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Department</TableHead>
                  <TableHead>Primary</TableHead>
                  <TableHead>From</TableHead>
                  <TableHead>To</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {employee.departmentAssignments.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                      No department assignments yet.
                    </TableCell>
                  </TableRow>
                ) : null}
                {employee.departmentAssignments.map((assignment) => (
                  <TableRow key={assignment.id}>
                    <TableCell className="font-medium">{assignment.department.name}</TableCell>
                    <TableCell>{assignment.isPrimary ? "Yes" : "No"}</TableCell>
                    <TableCell className="text-muted-foreground">{formatDay(assignment.startDate)}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {assignment.endDate ? formatDay(assignment.endDate) : "Current"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <ActionForm
              action={transferDepartmentAction.bind(null, ctx.organizationSlug, employee.id)}
              title="Transfer department"
              description={`The current primary assignment ends the day before the effective date. Currently in ${primary?.department.name ?? "no department"}.`}
              disabled={!canUpdate || archived || !canSeeDepartments}
              submitLabel="Transfer"
              fields={[
                {
                  name: "departmentId",
                  label: "New department",
                  kind: "select",
                  required: true,
                  options:
                    departments?.items.map((d) => ({ value: d.id, label: `${d.name} (${d.code})` })) ?? [],
                  placeholder: canSeeDepartments ? "Choose a department" : "Requires departments access",
                },
                {
                  name: "effectiveDate",
                  label: "Effective date",
                  kind: "date",
                  required: true,
                  defaultValue: today(),
                },
              ]}
            />
            {settings.multipleDepartmentAssignments ? (
              <ActionForm
                action={addDepartmentAssignmentAction.bind(null, ctx.organizationSlug, employee.id)}
                title="Add department assignment"
                description={`Multiple assignments are on. Currently assigned to ${openAssignments.length} department${openAssignments.length === 1 ? "" : "s"}.`}
                disabled={!canUpdate || archived || !canSeeDepartments}
                submitLabel="Add assignment"
                fields={[
                  {
                    name: "departmentId",
                    label: "Department",
                    kind: "select",
                    required: true,
                    options:
                      departments?.items.map((d) => ({ value: d.id, label: `${d.name} (${d.code})` })) ?? [],
                    placeholder: "Choose a department",
                  },
                  {
                    name: "startDate",
                    label: "Start date",
                    kind: "date",
                    required: true,
                    defaultValue: today(),
                  },
                  {
                    name: "isPrimary",
                    label: "Make this the primary department",
                    kind: "checkbox",
                    wide: true,
                  },
                ]}
              />
            ) : (
              <div className="rounded-2xl border border-dashed bg-card p-5 text-sm text-muted-foreground">
                Multiple department assignments are off for this organization. Turn them on in workforce
                settings to assign secondary departments.
              </div>
            )}
          </div>
        </div>
      ) : null}

      {tab === "account" ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <div className="rounded-2xl border bg-card p-5 text-sm">
            <h2 className="mb-3 font-medium">Login account</h2>
            {employee.membership ? (
              <dl className="grid grid-cols-2 gap-y-2">
                <dt className="text-muted-foreground">User</dt>
                <dd>{employee.membership.user.name}</dd>
                <dt className="text-muted-foreground">Email</dt>
                <dd>{employee.membership.user.email}</dd>
                <dt className="text-muted-foreground">Staff portal</dt>
                <dd>{employee.portalAccessEnabled ? "Enabled" : "Disabled"}</dd>
              </dl>
            ) : (
              <p className="text-muted-foreground">
                This employee has no login account. Their record works without one.
              </p>
            )}
          </div>
          {!canManageAccounts ? (
            <div className="rounded-2xl border border-dashed bg-card p-5 text-sm text-muted-foreground">
              You need account management permission to change login access.
            </div>
          ) : employee.membership ? (
            <div className="flex flex-col gap-4">
              <ActionForm
                action={setPortalAccessAction.bind(
                  null,
                  ctx.organizationSlug,
                  employee.id,
                  !employee.portalAccessEnabled,
                )}
                title={employee.portalAccessEnabled ? "Disable portal access" : "Enable portal access"}
                description="Turns the staff portal on or off. The account stays linked."
                disabled={archived}
                submitLabel={employee.portalAccessEnabled ? "Disable portal" : "Enable portal"}
                variant="outline"
              />
              <ActionForm
                action={revokeAccountAction.bind(null, ctx.organizationSlug, employee.id)}
                title="Revoke account access"
                description="Removes the login link and turns off the portal. The employee record and history are kept."
                disabled={archived}
                submitLabel="Revoke access"
                variant="destructive"
              />
            </div>
          ) : (
            <ActionForm
              action={linkAccountAction.bind(null, ctx.organizationSlug, employee.id)}
              title="Link an existing account"
              description="Only active members of this workspace can be linked, and each account links to one employee."
              disabled={archived || !members}
              submitLabel="Link account"
              fields={[
                {
                  name: "userId",
                  label: "Workspace member",
                  kind: "select",
                  required: true,
                  options:
                    members
                      ?.filter((m) => m.status === "ACTIVE")
                      .map((m) => ({ value: m.user.id, label: `${m.user.name} (${m.user.email})` })) ?? [],
                  placeholder: members ? "Choose a member" : "Requires member access",
                  wide: true,
                },
              ]}
            />
          )}
        </div>
      ) : null}

      {tab === "account" && canManageAccounts && !employee.membership ? (
        <ActionForm
          action={createInvitationAction.bind(null, ctx.organizationSlug, employee.id)}
          title="Create account and invite"
          description="If this email has no account yet, one is created now with no password. The employee sets their own password from the one-time link, which expires in 7 days."
          submitLabel="Create invitation"
          disabled={archived}
          fields={[{ name: "email", label: "Employee email", kind: "email", required: true }]}
        />
      ) : null}

      {tab === "history" ? (
        <div className="overflow-hidden rounded-2xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Effective</TableHead>
                <TableHead>Change</TableHead>
                <TableHead>Recorded by</TableHead>
                <TableHead>Recorded</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.map((event) => (
                <TableRow key={event.id}>
                  <TableCell className="text-muted-foreground">{formatDay(event.effectiveAt)}</TableCell>
                  <TableCell>
                    <span className="font-medium">{EVENT_LABEL[event.type] ?? event.type}</span>
                    {event.toValue ? (
                      <span className="ml-2 text-xs text-muted-foreground">
                        {JSON.stringify(event.toValue)}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{event.actor?.name ?? "System"}</TableCell>
                  <TableCell className="text-muted-foreground">{formatDay(event.createdAt)}</TableCell>
                </TableRow>
              ))}
              {history.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                    No history recorded yet.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </div>
      ) : null}

      {tab === "compensation" ? (
        !canViewCompensation || !compensation || !compensationSettings ? (
          <div className="rounded-2xl border border-dashed bg-card p-5 text-sm text-muted-foreground">
            Compensation is restricted. You need compensation access to view salaries for this employee.
          </div>
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            <div className="rounded-2xl border bg-card p-5 text-sm">
              <h2 className="mb-3 font-medium">Current salary</h2>
              {compensation.current ? (
                <dl className="grid grid-cols-2 gap-y-2">
                  <dt className="text-muted-foreground">Amount</dt>
                  <dd className="font-medium">
                    {compensation.current.baseAmount.toFixed(2)} {compensation.current.currency}
                  </dd>
                  <dt className="text-muted-foreground">Basis</dt>
                  <dd>{SALARY_TYPE_LABEL[compensation.current.salaryType]}</dd>
                  <dt className="text-muted-foreground">In effect since</dt>
                  <dd>{formatDay(compensation.current.effectiveFrom)}</dd>
                </dl>
              ) : (
                <p className="text-muted-foreground">No salary recorded yet.</p>
              )}
            </div>

            {canCreateCompensation || canUpdateCompensation ? (
              <ActionForm
                action={recordSalaryAction.bind(null, ctx.organizationSlug, employee.id)}
                title={compensation.current ? "Change salary" : "Record salary"}
                description="A change closes the current salary the day before this one starts. Earlier salaries stay in the history."
                submitLabel="Save salary"
                disabled={archived}
                fields={[
                  {
                    name: "salaryType",
                    label: "Basis",
                    kind: "select",
                    required: true,
                    defaultValue:
                      compensation.current?.salaryType ?? compensationSettings.enabledSalaryTypes[0],
                    options: compensationSettings.enabledSalaryTypes.map((value) => ({
                      value,
                      label: SALARY_TYPE_LABEL[value] ?? value,
                    })),
                  },
                  {
                    name: "baseAmount",
                    label: "Amount",
                    kind: "number",
                    required: true,
                    defaultValue: compensation.current?.baseAmount.toFixed(2),
                  },
                  {
                    name: "currency",
                    label: "Currency",
                    kind: "select",
                    required: true,
                    defaultValue:
                      compensation.current?.currency ?? compensationSettings.availableCurrencies[0],
                    options: compensationSettings.availableCurrencies.map((c) => ({ value: c, label: c })),
                  },
                  { name: "effectiveFrom", label: "Effective from", kind: "date", required: true },
                ]}
              />
            ) : null}

            <div className="overflow-hidden rounded-2xl border bg-card xl:col-span-2">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Component</TableHead>
                    <TableHead>Value</TableHead>
                    <TableHead>Method</TableHead>
                    <TableHead>From</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {compensation.assignments.map((assignment) => (
                    <TableRow key={assignment.id}>
                      <TableCell>
                        <span className="font-medium">{assignment.component.name}</span>
                        <span className="ml-2 font-mono text-xs text-muted-foreground">
                          {assignment.component.code}
                        </span>
                      </TableCell>
                      <TableCell>{assignment.assignedValue.toFixed(2)}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {assignment.calculationMethodOverride ?? "Component default"}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {formatDay(assignment.effectiveFrom)}
                      </TableCell>
                    </TableRow>
                  ))}
                  {compensation.assignments.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                        No allowances or deductions assigned.
                      </TableCell>
                    </TableRow>
                  ) : null}
                </TableBody>
              </Table>
            </div>

            {canUpdateCompensation ? (
              <>
                <ActionForm
                  action={assignComponentAction.bind(null, ctx.organizationSlug, employee.id)}
                  title="Assign component"
                  description="The value here is this employee's own. It does not change the component default. Periods for the same component cannot overlap."
                  submitLabel="Assign"
                  disabled={archived}
                  fields={[
                    {
                      name: "componentId",
                      label: "Component",
                      kind: "select",
                      required: true,
                      options: compensationComponents
                        .filter((c) => c.status === "ACTIVE")
                        .map((c) => ({ value: c.id, label: `${c.name} (${c.code})` })),
                      placeholder: "Choose a component",
                    },
                    { name: "assignedValue", label: "Value", kind: "number", required: true },
                    {
                      name: "calculationMethodOverride",
                      label: "Method override",
                      kind: "select",
                      options: CALCULATION_METHOD_OPTIONS,
                      placeholder: "Use component default",
                      hint: "Only for components that allow an override.",
                    },
                    { name: "effectiveFrom", label: "Effective from", kind: "date", required: true },
                  ]}
                />
                <ActionForm
                  action={endAssignmentAction.bind(null, ctx.organizationSlug, employee.id)}
                  title="End an assignment"
                  description="Ends an open allowance or deduction on the last day it applies."
                  submitLabel="End assignment"
                  disabled={archived || compensation.assignments.length === 0}
                  fields={[
                    {
                      name: "assignmentId",
                      label: "Assignment",
                      kind: "select",
                      required: true,
                      options: compensation.assignments.map((a) => ({
                        value: a.id,
                        label: `${a.component.name} from ${formatDay(a.effectiveFrom)}`,
                      })),
                      placeholder: "Choose an assignment",
                    },
                    { name: "effectiveUntil", label: "Last day", kind: "date", required: true },
                  ]}
                />
              </>
            ) : null}

            {canViewCompensationHistory ? (
              <div className="overflow-hidden rounded-2xl border bg-card xl:col-span-2">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>From</TableHead>
                      <TableHead>Until</TableHead>
                      <TableHead>Basis</TableHead>
                      <TableHead>Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {compensation.history.map((profile) => (
                      <TableRow key={profile.id}>
                        <TableCell>{formatDay(profile.effectiveFrom)}</TableCell>
                        <TableCell className="text-muted-foreground">
                          {profile.effectiveUntil ? formatDay(profile.effectiveUntil) : "Current"}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {SALARY_TYPE_LABEL[profile.salaryType]}
                        </TableCell>
                        <TableCell>
                          {profile.baseAmount.toFixed(2)} {profile.currency}
                        </TableCell>
                      </TableRow>
                    ))}
                    {compensation.history.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                          No salary history yet.
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </TableBody>
                </Table>
              </div>
            ) : null}
          </div>
        )
      ) : null}

      {tab === "documents" ? (
        <div className="flex flex-col gap-4">
          <div className="overflow-hidden rounded-2xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Title</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead>File</TableHead>
                  <TableHead>Size</TableHead>
                  <TableHead>Added</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {documents.map((document) => (
                  <TableRow key={document.id}>
                    <TableCell>
                      <a
                        href={`${base}/employees/${employee.id}/documents/${document.id}`}
                        className="font-medium underline underline-offset-4"
                        target="_blank"
                        rel="noreferrer"
                      >
                        {document.title}
                      </a>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {document.kind === "PHOTO" ? "Photo" : "Document"}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{document.originalFileName}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {Math.round(document.sizeBytes / 1024)} KB
                    </TableCell>
                    <TableCell className="text-muted-foreground">{formatDay(document.createdAt)}</TableCell>
                  </TableRow>
                ))}
                {documents.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                      No files yet.
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <ActionForm
              action={uploadDocumentAction.bind(null, ctx.organizationSlug, employee.id)}
              title="Upload a file"
              description="PDF, JPEG, PNG or WebP. Up to 10 MB for documents and 5 MB for photos. Uploading a new photo replaces the current one."
              submitLabel="Upload"
              disabled={!canUpdate || archived}
              fields={[
                {
                  name: "kind",
                  label: "Kind",
                  kind: "select",
                  required: true,
                  defaultValue: "DOCUMENT",
                  options: [
                    { value: "DOCUMENT", label: "Document" },
                    { value: "PHOTO", label: "Profile photo" },
                  ],
                },
                { name: "title", label: "Title", required: true, placeholder: "Nursing licence 2026" },
                {
                  name: "file",
                  label: "File",
                  kind: "file",
                  required: true,
                  accept: "application/pdf,image/jpeg,image/png,image/webp",
                  wide: true,
                },
              ]}
            />
            {documents.length > 0 ? (
              <ActionForm
                action={archiveDocumentAction.bind(null, ctx.organizationSlug, employee.id)}
                title="Archive a file"
                description="Archived files are kept for the record but hidden from this list."
                submitLabel="Archive file"
                variant="destructive"
                disabled={!canUpdate || archived}
                fields={[
                  {
                    name: "documentId",
                    label: "File",
                    kind: "select",
                    required: true,
                    options: documents.map((d) => ({ value: d.id, label: d.title })),
                    placeholder: "Choose a file",
                  },
                ]}
              />
            ) : null}
          </div>
        </div>
      ) : null}
    </PageContainer>
  );
}
