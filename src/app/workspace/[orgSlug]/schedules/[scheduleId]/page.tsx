import type { Metadata } from "next";
import Link from "next/link";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { StatusBadge } from "@/components/shared/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb } from "@/lib/tenancy";
import { getTenantContext } from "@/lib/tenancy/server";
import { listDepartmentEmployees } from "@/modules/departments/service";
import { getSchedule, listShiftTemplates } from "@/modules/scheduling/service";
import { monthDays, weekdayOf } from "@/modules/scheduling/time";

import { ActionForm } from "../../_workforce/action-form";
import {
  addAssignmentAction,
  approveScheduleAction,
  publishScheduleAction,
  removeAssignmentAction,
  returnScheduleAction,
  reviseScheduleAction,
  submitScheduleAction,
  toggleLockAction,
} from "../../_scheduling/actions";

export const metadata: Metadata = { title: `Schedule builder · ${appConfig.name}` };

const DEFAULT_CHIP = "#7c6cf0";
const DAY_MS = 86_400_000;

/** Adds days to a YYYY-MM-DD date, in UTC so the calendar never shifts with the server clock. */
function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The Monday on or before the given date. */
function mondayOf(date: string): string {
  const sundayFirst = weekdayOf(date);
  return addDays(date, -((sundayFirst + 6) % 7));
}

/** "07:00" -> "07", "07:30" -> "07:30". */
function clock(hhmm: string): string {
  return hhmm.endsWith(":00") ? hhmm.slice(0, 2) : hhmm;
}

function hours(minutes: number) {
  return `${Math.round(minutes / 60)}h`;
}

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

type Props = PageProps<"/workspace/[orgSlug]/schedules/[scheduleId]">;

export default async function SchedulePage({ params, searchParams }: Props) {
  const { orgSlug, scheduleId } = await params;
  const sp = await searchParams;
  const ctx = await getTenantContext(orgSlug);
  const base = `/workspace/${ctx.organizationSlug}`;

  if (!hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Schedule builder" breadcrumbs={[{ label: ctx.organizationName, href: base }]} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const db = getDb();
  const view = await getSchedule(db, ctx, scheduleId);
  const { schedule } = view;
  const monthDayList = monthDays(schedule.year, schedule.month);
  const monthLabel = new Date(Date.UTC(schedule.year, schedule.month - 1, 1)).toLocaleString("en", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  const [templates, roster, department] = await Promise.all([
    listShiftTemplates(db, ctx),
    hasTenantPermission(ctx, PERMISSIONS.DEPARTMENTS_VIEW)
      ? listDepartmentEmployees(db, ctx, schedule.departmentId)
      : Promise.resolve([]),
    tenantDb(db, ctx).department.findFirst({ where: { id: schedule.departmentId }, select: { name: true } }),
  ]);
  const activeTemplates = templates.filter((t) => t.status === "ACTIVE" && t.shiftType !== "NON_WORKING");
  const templateById = new Map(templates.map((t) => [t.id, t]));

  // Week shown in the grid: the Monday-to-Sunday week containing ?week, or the month's first week.
  const requestedWeek =
    typeof sp.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.week) ? sp.week : undefined;
  const weekStart = mondayOf(requestedWeek ?? monthDayList[0]!);
  const week = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const weekEnd = week[6]!;
  const weekLabel = `${new Date(Date.parse(`${weekStart}T00:00:00Z`)).toLocaleString("en", { month: "short", day: "numeric", timeZone: "UTC" })} – ${new Date(Date.parse(`${weekEnd}T00:00:00Z`)).toLocaleString("en", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`;
  const inMonth = (d: string) => d.slice(0, 7) === monthDayList[0]!.slice(0, 7);

  // Rows: everyone on the roster, plus anyone with a shift in this schedule.
  type Row = {
    id: string;
    name: string;
    number: string;
    minutes: number;
    cells: Map<string, typeof view.assignments>;
  };
  const rows = new Map<string, Row>();
  const rowFor = (id: string, name: string, number: string) => {
    const existing = rows.get(id);
    if (existing) return existing;
    const created: Row = { id, name, number, minutes: 0, cells: new Map() };
    rows.set(id, created);
    return created;
  };
  for (const r of roster)
    rowFor(r.employee.id, `${r.employee.firstName} ${r.employee.lastName}`, r.employee.employeeNumber);
  for (const a of view.assignments) {
    const row = rowFor(a.employeeId, a.employeeName, a.employeeNumber);
    row.minutes += a.paidMinutes;
    row.cells.set(a.workDate, [...(row.cells.get(a.workDate) ?? []), a]);
  }
  const rowList = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));

  // Legend: shift types present in this schedule.
  const legend = new Map<string, { name: string; color: string }>();
  for (const a of view.assignments) {
    const t = templateById.get(a.shiftTemplateId);
    if (!legend.has(a.shiftCode))
      legend.set(a.shiftCode, { name: t?.name ?? a.shiftCode, color: a.shiftColor || DEFAULT_CHIP });
  }

  const can = {
    edit: hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_EDIT_ASSIGNMENTS),
    lock: hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_LOCK_ASSIGNMENTS),
    submit: hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_SUBMIT),
    approve: hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_APPROVE),
    publish: hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_PUBLISH),
    revise: hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_UPDATE),
  };
  const editable = schedule.status === "DRAFT" || schedule.status === "RETURNED";

  const violationDays = new Set(view.violations.map((v) => v.workDate));
  const shortages = view.coverage.filter((c) => c.shortage > 0);
  const understaffedDays = new Set(shortages.map((c) => c.workDate)).size;
  const totalMinutes = view.assignments.reduce((sum, a) => sum + a.paidMinutes, 0);
  const crumbs = [
    { label: ctx.organizationName, href: base },
    { label: "Schedules", href: `${base}/schedules` },
    { label: `${monthLabel} · v${schedule.version}` },
  ];
  const weekHref = (start: string) => `${base}/schedules/${scheduleId}?week=${start}`;

  return (
    <PageContainer>
      <PageHeader
        title="Schedule builder"
        description="Create, review and publish department schedules. Every change is checked on the server."
        breadcrumbs={crumbs}
      />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <StatusBadge status={schedule.status} />
        <span className="text-sm text-muted-foreground">
          {monthLabel} · version {schedule.version} · times in {view.timeZone}
        </span>
      </div>

      {/* Schedule grid */}
      <section className="mb-6 rounded-xl border bg-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-medium">{department?.name ?? "Department"}</p>
            <p className="text-sm text-muted-foreground">{weekLabel}</p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
              href={weekHref(addDays(weekStart, -7))}
            >
              ← Previous
            </Link>
            <Link
              className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
              href={weekHref(mondayOf(monthDayList[0]!))}
            >
              This month
            </Link>
            <Link
              className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
              href={weekHref(addDays(weekStart, 7))}
            >
              Next →
            </Link>
          </div>
        </div>

        <div className="flex flex-col gap-4 xl:flex-row">
          <div className="min-w-0 flex-1 overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[760px] border-separate border-spacing-0 text-xs">
              <thead>
                <tr className="bg-muted/40">
                  <th className="sticky left-0 z-10 bg-muted/40 px-4 py-3 text-left text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                    Employee
                  </th>
                  {week.map((d) => {
                    const wd = weekdayOf(d);
                    const weekend = wd === 0 || wd === 6;
                    return (
                      <th
                        key={d}
                        className={`px-2 py-3 text-center font-medium ${weekend ? "text-destructive" : "text-muted-foreground"} ${violationDays.has(d) ? "bg-destructive/10" : ""}`}
                      >
                        <div className="text-[11px] uppercase">{WEEKDAY[wd]}</div>
                        <div
                          className={`text-sm ${inMonth(d) ? "text-foreground" : "text-muted-foreground/60"}`}
                        >
                          {Number(d.slice(8))}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rowList.map((row) => (
                  <tr key={row.id}>
                    <td className="sticky left-0 z-10 border-t bg-card px-4 py-2.5">
                      <div className="font-medium">{row.name}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {row.number} · {hours(row.minutes)}
                      </div>
                    </td>
                    {week.map((d) => {
                      const shifts = row.cells.get(d) ?? [];
                      return (
                        <td key={d} className="border-t p-1.5 align-top">
                          {shifts.length === 0 ? (
                            <div className="rounded-md bg-muted/50 py-2 text-center text-[11px] text-muted-foreground">
                              {inMonth(d) ? "OFF" : ""}
                            </div>
                          ) : (
                            <div className="flex flex-col gap-1">
                              {shifts.map((a) => {
                                const t = templateById.get(a.shiftTemplateId);
                                return (
                                  <div
                                    key={a.id}
                                    title={a.locked ? `${a.shiftCode} (locked)` : a.shiftCode}
                                    className="rounded-md px-1.5 py-1.5 text-center text-[11px] font-semibold text-black/80"
                                    style={{ backgroundColor: a.shiftColor || DEFAULT_CHIP }}
                                  >
                                    {t ? `${clock(t.startTime)}–${clock(t.endTime)} ${t.name}` : a.shiftCode}
                                    {a.locked ? <span className="ml-1">•</span> : null}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {rowList.length === 0 ? (
                  <tr>
                    <td className="px-4 py-6 text-muted-foreground" colSpan={8}>
                      No staff in this department yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <aside className="w-full shrink-0 rounded-lg border xl:w-64">
            <div className="border-b px-4 py-3">
              <p className="text-sm font-medium">Staff</p>
              <p className="text-xs text-muted-foreground">
                {rowList.length} people · {view.assignments.length} shifts
              </p>
            </div>
            <ul className="max-h-[28rem] divide-y overflow-y-auto">
              {rowList.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <span className="truncate text-sm">{row.name}</span>
                  <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium">
                    {hours(row.minutes)}
                  </span>
                </li>
              ))}
            </ul>
          </aside>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
          {[...legend.entries()].map(([code, item]) => (
            <span key={code} className="inline-flex items-center gap-1.5">
              <span className="size-3 rounded-sm" style={{ backgroundColor: item.color }} />
              {item.name}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <span className="size-3 rounded-sm bg-muted" /> Day off
          </span>
        </div>
      </section>

      {/* Validation */}
      <section className="mb-6 rounded-xl border bg-card p-5">
        <h2 className="mb-4 text-base font-medium">Schedule validation</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            {view.violations.length === 0 ? (
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-700">
                No conflicts
              </span>
            ) : (
              <span className="rounded-full bg-red-100 px-2.5 py-1 text-xs font-medium text-red-700">
                {view.violations.length} conflicts
              </span>
            )}
            <p className="mt-2 text-xs text-muted-foreground">Rest, leave, availability and hour limits</p>
          </div>
          <div>
            {understaffedDays === 0 ? (
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-700">
                Coverage OK
              </span>
            ) : (
              <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-700">
                {understaffedDays} understaffed {understaffedDays === 1 ? "day" : "days"}
              </span>
            )}
            <p className="mt-2 text-xs text-muted-foreground">Minimum staffing per shift</p>
          </div>
          <div>
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium">
              {hours(totalMinutes)} paid
            </span>
            <p className="mt-2 text-xs text-muted-foreground">{view.assignments.length} shifts this month</p>
          </div>
        </div>
        {view.violations.length > 0 ? (
          <ul className="mt-4 list-disc space-y-0.5 pl-5 text-sm text-destructive">
            {view.violations.map((v, i) => (
              <li key={`${v.code}-${v.employeeId}-${v.workDate}-${i}`}>{v.message}</li>
            ))}
          </ul>
        ) : null}
      </section>

      {/* Workflow */}
      <section className="mb-8 flex flex-wrap gap-4">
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
              title="Approve & publish"
              description="Publishing makes shifts visible to employees and archives the previous published version."
              submitLabel="Publish schedule"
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
        <section className="mb-8 max-w-2xl">
          <ActionForm
            action={addAssignmentAction.bind(null, orgSlug, scheduleId)}
            title="Add shift"
            description="Checked against rest, leave, availability and hour limits before it is saved."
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
                  label: `${t.name} · ${t.startTime}–${t.endTime}`,
                })),
              },
              { name: "workDate", label: "Date", kind: "date", required: true, defaultValue: weekStart },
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
