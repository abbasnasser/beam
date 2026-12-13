import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { SegmentedControl, type SegmentedOption } from "@/components/shared/segmented-control";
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
const DEFAULT_CHIP = "#84cc16";

function hours(minutes: number) {
  return `${Math.round(minutes / 60)}h`;
}

type Props = PageProps<"/workspace/[orgSlug]/schedules/[scheduleId]">;

export default async function SchedulePage({ params, searchParams }: Props) {
  const { orgSlug, scheduleId } = await params;
  const sp = await searchParams;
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
  const monthLabel = new Date(Date.UTC(schedule.year, schedule.month - 1, 1)).toLocaleString("en", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const crumbs = [
    { label: ctx.organizationName, href: base },
    { label: "Schedules", href: `${base}/schedules` },
    { label: `${monthLabel} · v${schedule.version}` },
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

  // Member rows: everyone on the roster plus anyone with a shift this month.
  type Member = {
    id: string;
    name: string;
    number: string;
    paidMinutes: number;
    shifts: number;
    cells: Map<string, { code: string; color: string; locked: boolean; assignmentId: string }>;
  };
  const members = new Map<string, Member>();
  const ensure = (id: string, name: string, number: string) => {
    const existing = members.get(id);
    if (existing) return existing;
    const created: Member = { id, name, number, paidMinutes: 0, shifts: 0, cells: new Map() };
    members.set(id, created);
    return created;
  };
  for (const r of roster)
    ensure(r.employee.id, `${r.employee.firstName} ${r.employee.lastName}`, r.employee.employeeNumber);
  for (const a of view.assignments) {
    const m = ensure(a.employeeId, a.employeeName, a.employeeNumber);
    m.paidMinutes += a.paidMinutes;
    m.shifts += 1;
    m.cells.set(a.workDate, {
      code: a.shiftCode,
      color: a.shiftColor || DEFAULT_CHIP,
      locked: a.locked,
      assignmentId: a.id,
    });
  }
  const memberList = [...members.values()].sort((a, b) => a.name.localeCompare(b.name));

  // By shift: one row per shift template instead of per person.
  const byShift = new Map<
    string,
    { code: string; color: string; cells: Map<string, number>; minutes: number }
  >();
  for (const a of view.assignments) {
    const row = byShift.get(a.shiftCode) ?? {
      code: a.shiftCode,
      color: a.shiftColor || DEFAULT_CHIP,
      cells: new Map(),
      minutes: 0,
    };
    row.cells.set(a.workDate, (row.cells.get(a.workDate) ?? 0) + 1);
    row.minutes += a.paidMinutes;
    byShift.set(a.shiftCode, row);
  }

  const view2 = sp.view === "shift" ? "shift" : "member";
  const viewOptions: SegmentedOption[] = [
    { label: "By member", href: `${base}/schedules/${scheduleId}?view=member`, active: view2 === "member" },
    { label: "By shift", href: `${base}/schedules/${scheduleId}?view=shift`, active: view2 === "shift" },
  ];

  const violationDays = new Set(view.violations.map((v) => v.workDate));
  const shortages = view.coverage.filter((c) => c.shortage > 0);
  const totalMinutes = view.assignments.reduce((sum, a) => sum + a.paidMinutes, 0);

  return (
    <PageContainer>
      <PageHeader
        title={`${monthLabel} schedule`}
        description={`Times in ${view.timeZone}. Every change is checked on the server.`}
        breadcrumbs={crumbs}
      />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <StatusBadge status={schedule.status} />
        <span className="text-sm text-muted-foreground">
          {view.assignments.length} shifts · {hours(totalMinutes)} paid · {view.violations.length} conflicts ·{" "}
          {shortages.length} understaffed days
        </span>
      </div>

      {view.violations.length > 0 ? (
        <section className="mb-4 rounded-lg border border-destructive/40 p-3 text-sm">
          <p className="mb-1 font-medium">Conflicts</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {view.violations.map((v, i) => (
              <li key={`${v.code}-${v.employeeId}-${v.workDate}-${i}`}>{v.message}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="mb-3">
        <SegmentedControl label="Schedule view" options={viewOptions} />
      </div>

      <div className="flex flex-col gap-4 xl:flex-row">
        <div className="min-w-0 flex-1 overflow-x-auto rounded-xl border bg-card">
          <table className="min-w-max border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 w-56 bg-card px-4 py-3 text-left text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                  {view2 === "member" ? "Member" : "Shift"}
                </th>
                {days.map((d) => {
                  const wd = weekdayOf(d);
                  const weekend = wd === 0 || wd === 6;
                  const bad = violationDays.has(d);
                  return (
                    <th
                      key={d}
                      className={`min-w-10 px-1 py-2 text-center font-normal ${weekend ? "bg-destructive/5" : ""}`}
                    >
                      <div
                        className={`text-[10px] tracking-wide uppercase ${weekend ? "text-destructive" : "text-muted-foreground"}`}
                      >
                        {WEEKDAY[wd]}
                      </div>
                      <div
                        className={`text-xs font-medium ${bad ? "text-destructive" : weekend ? "text-destructive" : ""}`}
                      >
                        {Number(d.slice(8))}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {view2 === "member"
                ? memberList.map((m) => (
                    <tr key={m.id} className="group">
                      <td className="sticky left-0 z-10 border-t bg-card px-4 py-2">
                        <div className="flex items-center gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{m.name}</div>
                            <div className="text-[11px] text-muted-foreground">{m.number}</div>
                          </div>
                          <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium">
                            {hours(m.paidMinutes)}
                          </span>
                        </div>
                      </td>
                      {days.map((d) => {
                        const wd = weekdayOf(d);
                        const weekend = wd === 0 || wd === 6;
                        const cell = m.cells.get(d);
                        return (
                          <td
                            key={d}
                            className={`border-t p-1 text-center ${weekend ? "bg-destructive/5" : ""}`}
                          >
                            {cell ? (
                              <span
                                title={cell.locked ? `${cell.code} (locked)` : cell.code}
                                className="inline-flex h-8 min-w-8 items-center justify-center rounded-md px-1 text-[11px] font-semibold text-black/80"
                                style={{ backgroundColor: cell.color }}
                              >
                                {cell.code}
                                {cell.locked ? <span className="ml-0.5">•</span> : null}
                              </span>
                            ) : (
                              <span className="inline-flex h-8 min-w-8 items-center justify-center rounded-md bg-muted/60 text-[11px] text-muted-foreground">
                                off
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                : [...byShift.values()].map((row) => (
                    <tr key={row.code}>
                      <td className="sticky left-0 z-10 border-t bg-card px-4 py-2">
                        <div className="flex items-center gap-3">
                          <span
                            className="inline-flex h-6 min-w-8 items-center justify-center rounded-md px-1.5 text-[11px] font-semibold text-black/80"
                            style={{ backgroundColor: row.color }}
                          >
                            {row.code}
                          </span>
                          <span className="ml-auto rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium">
                            {hours(row.minutes)}
                          </span>
                        </div>
                      </td>
                      {days.map((d) => {
                        const wd = weekdayOf(d);
                        const weekend = wd === 0 || wd === 6;
                        const count = row.cells.get(d) ?? 0;
                        return (
                          <td
                            key={d}
                            className={`border-t p-1 text-center ${weekend ? "bg-destructive/5" : ""}`}
                          >
                            <span
                              className={`inline-flex h-8 min-w-8 items-center justify-center rounded-md text-[11px] font-semibold ${count ? "text-black/80" : "text-muted-foreground"}`}
                              style={count ? { backgroundColor: row.color } : undefined}
                            >
                              {count || ""}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
              {view2 === "member" && memberList.length === 0 ? (
                <tr>
                  <td className="px-4 py-6 text-muted-foreground" colSpan={days.length + 1}>
                    No staff in this department yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <aside className="w-full shrink-0 rounded-xl border bg-card xl:w-72">
          <div className="border-b px-4 py-3">
            <p className="text-sm font-medium">Staff</p>
            <p className="text-xs text-muted-foreground">
              {memberList.length} people · {view.assignments.length} shifts
            </p>
          </div>
          <ul className="max-h-[32rem] divide-y overflow-y-auto">
            {memberList.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{m.name}</div>
                  <div className="text-[11px] text-muted-foreground">{m.shifts} shifts</div>
                </div>
                <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium">
                  {hours(m.paidMinutes)}
                </span>
              </li>
            ))}
          </ul>
          {shortages.length > 0 ? (
            <div className="border-t px-4 py-3 text-xs">
              <p className="mb-1 font-medium">Understaffed</p>
              <ul className="space-y-0.5 text-muted-foreground">
                {shortages.slice(0, 12).map((c) => (
                  <li key={`${c.workDate}-${c.shiftTemplateId}`}>
                    {c.workDate}: {c.assigned} of {c.minHeadcount}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </aside>
      </div>

      <section className="mt-6 flex flex-wrap gap-4">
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

      {editable && can.edit ? (
        <section className="mt-8 max-w-2xl">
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

      <h2 className="mt-8 mb-3 text-lg font-medium">Shifts</h2>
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
