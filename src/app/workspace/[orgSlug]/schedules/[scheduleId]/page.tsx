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
import { listDepartmentEmployees } from "@/modules/departments/service";
import { getSchedule, listShiftTemplates } from "@/modules/scheduling/service";
import { monthDays, weekdayOf } from "@/modules/scheduling/time";

import { ActionForm } from "../../_workforce/action-form";
import {
  addAssignmentAction,
  approveScheduleAction,
  generateAction,
  publishScheduleAction,
  removeAssignmentAction,
  returnScheduleAction,
  reviseScheduleAction,
  submitScheduleAction,
  toggleLockAction,
} from "../../_scheduling/actions";

export const metadata: Metadata = { title: `Schedule · ${appConfig.name}` };

const WEEKDAY = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

export default async function SchedulePage({
  params,
}: PageProps<"/workspace/[orgSlug]/schedules/[scheduleId]">) {
  const { orgSlug, scheduleId } = await params;
  const ctx = await getTenantContext(orgSlug);
  const base = `/workspace/${ctx.organizationSlug}`;

  if (!hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Schedule" breadcrumbs={[{ label: ctx.organizationName, href: base }]} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const db = getDb();
  const view = await getSchedule(db, ctx, scheduleId);
  const { schedule } = view;
  const days = monthDays(schedule.year, schedule.month);
  const crumbs = [
    { label: ctx.organizationName, href: base },
    { label: "Schedules", href: `${base}/schedules` },
    { label: `${schedule.year}-${String(schedule.month).padStart(2, "0")} · v${schedule.version}` },
  ];

  const can = {
    edit: hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_EDIT_ASSIGNMENTS),
    lock: hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_LOCK_ASSIGNMENTS),
    generate: hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_GENERATE),
    submit: hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_SUBMIT),
    approve: hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_APPROVE),
    publish: hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_PUBLISH),
    revise: hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_UPDATE),
  };
  const editable = schedule.status === "DRAFT" || schedule.status === "RETURNED";

  const [templates, roster] = await Promise.all([
    listShiftTemplates(db, ctx),
    hasTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_VIEW)
      ? listDepartmentEmployees(db, ctx, schedule.departmentId)
      : Promise.resolve([]),
  ]);
  const activeTemplates = templates.filter((t) => t.status === "ACTIVE" && t.shiftType !== "NON_WORKING");

  // Grid rows: one per employee who has a shift this month.
  const rows = new Map<string, { name: string; number: string; cells: Map<string, string> }>();
  for (const a of view.assignments) {
    const row = rows.get(a.employeeId) ?? {
      name: a.employeeName,
      number: a.employeeNumber,
      cells: new Map(),
    };
    row.cells.set(a.workDate, a.shiftCode);
    rows.set(a.employeeId, row);
  }
  const violationDays = new Set(view.violations.map((v) => v.workDate));
  const shortages = view.coverage.filter((c) => c.shortage > 0);

  return (
    <PageContainer>
      <PageHeader
        title={`${schedule.year}-${String(schedule.month).padStart(2, "0")} schedule`}
        description={`Times in ${view.timeZone}. Status changes are checked on the server.`}
        breadcrumbs={crumbs}
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <StatusBadge status={schedule.status} />
        <span className="text-sm text-muted-foreground">
          {view.assignments.length} shifts · {view.violations.length} conflicts · {shortages.length}{" "}
          understaffed days
        </span>
      </div>

      <section className="mb-6 flex flex-wrap gap-4">
        {editable && can.generate ? (
          <div className="w-full max-w-md">
            <ActionForm
              action={generateAction.bind(null, orgSlug, scheduleId)}
              title="Generate proposal"
              description="Replaces unlocked shifts with a solver proposal saved as a draft. Nothing is approved automatically."
              submitLabel="Generate"
              variant="outline"
            />
          </div>
        ) : null}
        {editable && can.submit ? (
          <div className="w-full max-w-md">
            <ActionForm
              action={submitScheduleAction.bind(null, orgSlug, scheduleId)}
              title="Submit for approval"
              submitLabel="Submit"
              fields={[{ name: "comment", label: "Note for approver", kind: "textarea" }]}
            />
          </div>
        ) : null}
        {schedule.status === "PENDING_APPROVAL" && can.approve ? (
          <>
            <div className="w-full max-w-md">
              <ActionForm
                action={approveScheduleAction.bind(null, orgSlug, scheduleId)}
                title="Approve"
                description="You cannot approve a schedule you submitted."
                submitLabel="Approve"
                fields={[{ name: "comment", label: "Comment", kind: "textarea" }]}
              />
            </div>
            <div className="w-full max-w-md">
              <ActionForm
                action={returnScheduleAction.bind(null, orgSlug, scheduleId)}
                title="Return to author"
                submitLabel="Return"
                variant="outline"
                fields={[{ name: "comment", label: "What to change", kind: "textarea" }]}
              />
            </div>
          </>
        ) : null}
        {schedule.status === "APPROVED" && can.publish ? (
          <div className="w-full max-w-md">
            <ActionForm
              action={publishScheduleAction.bind(null, orgSlug, scheduleId)}
              title="Publish"
              description="Publishing makes shifts visible to employees and archives the previous published version."
              submitLabel="Publish"
            />
          </div>
        ) : null}
        {(schedule.status === "PUBLISHED" || schedule.status === "ARCHIVED") && can.revise ? (
          <div className="w-full max-w-md">
            <ActionForm
              action={reviseScheduleAction.bind(null, orgSlug, scheduleId)}
              title="Create revision"
              description="Copies this version into a new draft. The published version is not changed."
              submitLabel="Create revision"
              variant="outline"
            />
          </div>
        ) : null}
      </section>

      {view.violations.length > 0 ? (
        <section className="mb-6 rounded-lg border border-destructive/40 p-4">
          <h2 className="mb-2 font-medium">Conflicts</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {view.violations.map((v, i) => (
              <li key={`${v.code}-${v.employeeId}-${v.workDate}-${i}`}>{v.message}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {shortages.length > 0 ? (
        <section className="mb-6 rounded-lg border p-4">
          <h2 className="mb-2 font-medium">Understaffed</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {shortages.map((c) => (
              <li key={`${c.workDate}-${c.shiftTemplateId}`}>
                {c.workDate}: {c.assigned} of {c.minHeadcount} needed
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="mb-8 overflow-x-auto rounded-lg border">
        <table className="min-w-max text-xs">
          <thead>
            <tr>
              <th className="sticky left-0 bg-background px-3 py-2 text-left font-medium">Employee</th>
              {days.map((d) => (
                <th
                  key={d}
                  className={`px-1 py-2 text-center font-normal ${violationDays.has(d) ? "text-destructive" : "text-muted-foreground"}`}
                >
                  <div>{WEEKDAY[weekdayOf(d)]}</div>
                  <div>{Number(d.slice(8))}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...rows.entries()].map(([employeeId, row]) => (
              <tr key={employeeId} className="border-t">
                <td className="sticky left-0 bg-background px-3 py-2 whitespace-nowrap">
                  {row.name} <span className="text-muted-foreground">{row.number}</span>
                </td>
                {days.map((d) => (
                  <td key={d} className="px-1 py-2 text-center font-mono">
                    {row.cells.get(d) ?? ""}
                  </td>
                ))}
              </tr>
            ))}
            {rows.size === 0 ? (
              <tr>
                <td className="px-3 py-4 text-muted-foreground" colSpan={days.length + 1}>
                  No shifts yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {editable && can.edit ? (
        <section className="mb-8 max-w-2xl">
          <ActionForm
            action={addAssignmentAction.bind(null, orgSlug, scheduleId)}
            title="Add shift"
            description="Every change is checked against rest, leave, availability and hour limits before it is saved."
            submitLabel="Add shift"
            fields={[
              {
                name: "employeeId",
                label: "Employee",
                kind: "select",
                required: true,
                options: roster.map((r) => ({
                  value: r.employee.id,
                  label: `${r.employee.firstName} ${r.employee.lastName} (${r.employee.employeeNumber})`,
                })),
              },
              {
                name: "shiftTemplateId",
                label: "Shift",
                kind: "select",
                required: true,
                options: activeTemplates.map((t) => ({
                  value: t.id,
                  label: `${t.code} · ${t.startTime}–${t.endTime}`,
                })),
              },
              { name: "workDate", label: "Date", kind: "date", required: true, defaultValue: days[0] },
            ]}
          />
        </section>
      ) : null}

      <h2 className="mb-3 text-lg font-medium">Shifts</h2>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Date</TableHead>
            <TableHead>Employee</TableHead>
            <TableHead>Shift</TableHead>
            <TableHead>Paid</TableHead>
            <TableHead>Source</TableHead>
            <TableHead>Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {view.assignments.map((a) => (
            <TableRow key={a.id}>
              <TableCell>{a.workDate}</TableCell>
              <TableCell>{a.employeeName}</TableCell>
              <TableCell>
                {a.shiftCode} {a.locked ? <StatusBadge status="LOCKED" /> : null}
              </TableCell>
              <TableCell>{(a.paidMinutes / 60).toFixed(1)} h</TableCell>
              <TableCell>{a.source.toLowerCase()}</TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-2">
                  {editable && can.lock ? (
                    <ActionForm
                      action={toggleLockAction.bind(null, orgSlug, scheduleId, a.id, !a.locked)}
                      submitLabel={a.locked ? "Unlock" : "Lock"}
                      variant="outline"
                    />
                  ) : null}
                  {editable && can.edit && !a.locked ? (
                    <ActionForm
                      action={removeAssignmentAction.bind(null, orgSlug, scheduleId, a.id)}
                      submitLabel="Remove"
                      variant="destructive"
                    />
                  ) : null}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </PageContainer>
  );
}
