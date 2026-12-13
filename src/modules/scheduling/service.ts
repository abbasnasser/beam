import type { PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import type { RequestMeta } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import { assertTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb, type TenantContext } from "@/lib/tenancy";
import { parseOrThrow } from "@/lib/validation";

import {
  checkAssignments,
  computeCoverage,
  type EmployeeRules,
  type ProposedShift,
  type Violation,
} from "./constraints";
import {
  assignmentSchema,
  availabilitySchema,
  createScheduleSchema,
  leaveRequestSchema,
  reasonSchema,
  shiftTemplateSchema,
  staffingRequirementSchema,
} from "./schemas";
import { type SolverProblem, solveRoster, type SolverFetch } from "./solver-client";
import { monthDays, parseHHMM, shiftTiming, weekdayOf } from "./time";

/**
 * Scheduling service. Business rules live here and in constraints.ts; the
 * solver (services/scheduler) only proposes. Nothing is approved or published
 * automatically. Published versions are never edited in place.
 */

type Tx = Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0];

const toYmd = (date: Date): string => date.toISOString().slice(0, 10);
const asDay = (ymd: string): Date => new Date(`${ymd}T00:00:00.000Z`);

// ---------------------------------------------------------------------------
// Shift templates
// ---------------------------------------------------------------------------

export async function listShiftTemplates(db: PrismaClient, ctx: TenantContext) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_VIEW);
  return tenantDb(db, ctx).shiftTemplate.findMany({ orderBy: [{ status: "asc" }, { code: "asc" }] });
}

export async function createShiftTemplate(
  db: PrismaClient,
  ctx: TenantContext,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_MANAGE_TEMPLATES);
  const input = parseOrThrow(shiftTemplateSchema, rawInput);
  if (input.startTime === input.endTime && input.shiftType !== "FLEXIBLE") {
    throw new AppError("VALIDATION_ERROR", "A shift cannot start and end at the same time.");
  }
  if (input.breakMinutes > 0 && input.paidBreakMinutes > input.breakMinutes) {
    throw new AppError("VALIDATION_ERROR", "Paid break cannot be longer than the unpaid break it replaces.");
  }
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const taken = await scoped.shiftTemplate.findFirst({ where: { code: input.code }, select: { id: true } });
    if (taken) throw new AppError("CONFLICT", "A shift template with this code already exists.");
    const created = await scoped.shiftTemplate.create({
      data: {
        organizationId: ctx.organizationId,
        name: input.name,
        code: input.code,
        description: input.description,
        startTime: input.startTime,
        endTime: input.endTime,
        breakMinutes: input.breakMinutes,
        paidBreakMinutes: input.paidBreakMinutes,
        shiftType: input.shiftType,
        color: input.color,
      },
    });
    await recordAudit(scoped, {
      action: "schedule.template_created",
      entityType: "shift_template",
      entityId: created.id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { code: created.code, shiftType: created.shiftType },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return created;
  });
}

export async function setShiftTemplateStatus(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  status: "ACTIVE" | "INACTIVE",
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_MANAGE_TEMPLATES);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const template = await scoped.shiftTemplate.findFirst({
      where: { id },
      select: { id: true, code: true },
    });
    if (!template) throw new AppError("NOT_FOUND", "Shift template not found.");
    const updated = await scoped.shiftTemplate.update({ where: { id }, data: { status } });
    await recordAudit(scoped, {
      action: "schedule.template_status_changed",
      entityType: "shift_template",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { code: template.code, status },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Availability, leave and staffing requirements
// ---------------------------------------------------------------------------

export async function getEmployeeAvailability(db: PrismaClient, ctx: TenantContext, employeeId: string) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_VIEW);
  return tenantDb(db, ctx).employeeAvailability.findFirst({ where: { employeeId } });
}

export async function setEmployeeAvailability(
  db: PrismaClient,
  ctx: TenantContext,
  employeeId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_MANAGE_AVAILABILITY);
  const input = parseOrThrow(availabilitySchema, rawInput);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const employee = await scoped.employee.findFirst({ where: { id: employeeId }, select: { id: true } });
    if (!employee) throw new AppError("NOT_FOUND", "Employee not found.");
    const data = {
      maxMonthlyMinutes: input.maxMonthlyHours === null ? null : Math.round(input.maxMonthlyHours * 60),
      contractualMonthlyMinutes:
        input.contractualMonthlyHours === null ? null : Math.round(input.contractualMonthlyHours * 60),
      minRestMinutes: Math.round(input.minRestHours * 60),
      maxConsecutiveDays: input.maxConsecutiveDays,
      preferredWeekdays: input.preferredWeekdays,
      unavailableDates: input.unavailableDates.map(asDay),
      preferredShiftTypes: input.preferredShiftTypes,
    };
    const saved = await scoped.employeeAvailability.upsert({
      where: { employeeId },
      create: { organizationId: ctx.organizationId, employeeId, ...data },
      update: data,
    });
    await recordAudit(scoped, {
      action: "schedule.availability_updated",
      entityType: "employee",
      entityId: employeeId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { unavailableDays: input.unavailableDates.length },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return saved;
  });
}

/** Records leave. Leave only blocks scheduling once it is approved. */
export async function createLeaveRequest(
  db: PrismaClient,
  ctx: TenantContext,
  employeeId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.LEAVE_MANAGE);
  const input = parseOrThrow(leaveRequestSchema, rawInput);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const employee = await scoped.employee.findFirst({ where: { id: employeeId }, select: { id: true } });
    if (!employee) throw new AppError("NOT_FOUND", "Employee not found.");
    const created = await scoped.leaveRequest.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId,
        startDate: asDay(input.startDate),
        endDate: asDay(input.endDate),
        reason: input.reason,
        status: "PENDING",
      },
    });
    await recordAudit(scoped, {
      action: "schedule.leave_requested",
      entityType: "employee",
      entityId: employeeId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { leaveId: created.id },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return created;
  });
}

export async function decideLeaveRequest(
  db: PrismaClient,
  ctx: TenantContext,
  leaveId: string,
  decision: "APPROVED" | "REJECTED",
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.LEAVE_MANAGE);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const leave = await scoped.leaveRequest.findFirst({
      where: { id: leaveId, status: "PENDING" },
      select: { id: true, employeeId: true },
    });
    if (!leave) throw new AppError("NOT_FOUND", "No pending leave request with that id.");
    const updated = await scoped.leaveRequest.update({
      where: { id: leaveId },
      data: { status: decision, decidedById: ctx.userId },
    });
    await recordAudit(scoped, {
      action: `schedule.leave_${decision.toLowerCase()}`,
      entityType: "employee",
      entityId: leave.employeeId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { leaveId },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

export async function listStaffingRequirements(db: PrismaClient, ctx: TenantContext, departmentId: string) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_VIEW);
  return tenantDb(db, ctx).staffingRequirement.findMany({
    where: { departmentId },
    include: { shiftTemplate: { select: { code: true, name: true } }, jobType: { select: { name: true } } },
    orderBy: [{ weekday: "asc" }, { shiftTemplateId: "asc" }],
  });
}

export async function createStaffingRequirement(
  db: PrismaClient,
  ctx: TenantContext,
  departmentId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_MANAGE_STAFFING);
  const input = parseOrThrow(staffingRequirementSchema, rawInput);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const department = await scoped.department.findFirst({
      where: { id: departmentId },
      select: { id: true },
    });
    if (!department) throw new AppError("NOT_FOUND", "Department not found.");
    const template = await scoped.shiftTemplate.findFirst({
      where: { id: input.shiftTemplateId, status: "ACTIVE" },
      select: { id: true },
    });
    if (!template) throw new AppError("VALIDATION_ERROR", "Choose an active shift template.");
    const created = await scoped.staffingRequirement.create({
      data: {
        organizationId: ctx.organizationId,
        departmentId,
        shiftTemplateId: input.shiftTemplateId,
        jobTypeId: input.jobTypeId,
        weekday: input.weekday ?? null,
        minHeadcount: input.minHeadcount,
        maxHeadcount: input.maxHeadcount ?? null,
      },
    });
    await recordAudit(scoped, {
      action: "schedule.staffing_requirement_created",
      entityType: "department",
      entityId: departmentId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { requirementId: created.id, minHeadcount: input.minHeadcount },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return created;
  });
}

export async function deleteStaffingRequirement(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_MANAGE_STAFFING);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const row = await scoped.staffingRequirement.findFirst({
      where: { id },
      select: { id: true, departmentId: true },
    });
    if (!row) throw new AppError("NOT_FOUND", "Staffing requirement not found.");
    await scoped.staffingRequirement.delete({ where: { id } });
    await recordAudit(scoped, {
      action: "schedule.staffing_requirement_deleted",
      entityType: "department",
      entityId: row.departmentId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { requirementId: id },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
  });
}

// ---------------------------------------------------------------------------
// Schedules
// ---------------------------------------------------------------------------

export async function listSchedules(db: PrismaClient, ctx: TenantContext, departmentId?: string) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_VIEW);
  return tenantDb(db, ctx).schedule.findMany({
    where: departmentId ? { departmentId } : {},
    include: { department: { select: { name: true, code: true } } },
    orderBy: [{ year: "desc" }, { month: "desc" }, { version: "desc" }],
  });
}

export async function createSchedule(
  db: PrismaClient,
  ctx: TenantContext,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_CREATE);
  const input = parseOrThrow(createScheduleSchema, rawInput);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const department = await scoped.department.findFirst({
      where: { id: input.departmentId },
      select: { id: true },
    });
    if (!department) throw new AppError("NOT_FOUND", "Department not found.");
    const existing = await scoped.schedule.findFirst({
      where: { departmentId: input.departmentId, year: input.year, month: input.month },
      orderBy: { version: "desc" },
      select: { id: true },
    });
    if (existing) throw new AppError("CONFLICT", "A schedule already exists for this department and month.");
    const created = await scoped.schedule.create({
      data: {
        organizationId: ctx.organizationId,
        departmentId: input.departmentId,
        year: input.year,
        month: input.month,
        version: 1,
        status: "DRAFT",
        createdById: ctx.userId,
      },
    });
    await recordAudit(scoped, {
      action: "schedule.created",
      entityType: "schedule",
      entityId: created.id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { year: input.year, month: input.month, version: 1 },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return created;
  });
}

/** Builds the rules and shifts for a schedule. Used by every check and by generation. */
async function loadContext(scoped: Tx, organizationId: string, scheduleId: string) {
  const schedule = await scoped.schedule.findFirst({ where: { id: scheduleId } });
  if (!schedule) throw new AppError("NOT_FOUND", "Schedule not found.");
  const settings = await scoped.organizationSettings.findFirst({
    select: { scheduleTimeZone: true, scheduleSeparationOfDuties: true },
  });
  const timeZone = settings?.scheduleTimeZone ?? "UTC";
  const days = monthDays(schedule.year, schedule.month);
  const monthStart = asDay(days[0]!);
  const monthEnd = asDay(days[days.length - 1]!);

  const templates = await scoped.shiftTemplate.findMany({ where: { organizationId } });
  const templateById = new Map(templates.map((t) => [t.id, t]));

  const memberships = await scoped.employeeDepartmentAssignment.findMany({
    where: {
      departmentId: schedule.departmentId,
      endDate: null,
      employee: { archivedAt: null, employmentStatus: { not: "TERMINATED" } },
    },
    select: { employeeId: true, employee: { select: { jobTypeId: true } } },
  });
  const employeeIds = [...new Set(memberships.map((m) => m.employeeId))];
  const jobTypeByEmployee = new Map(memberships.map((m) => [m.employeeId, m.employee.jobTypeId]));

  const availability = await scoped.employeeAvailability.findMany({
    where: { employeeId: { in: employeeIds } },
  });
  const availabilityByEmployee = new Map(availability.map((a) => [a.employeeId, a]));

  const leave = await scoped.leaveRequest.findMany({
    where: {
      employeeId: { in: employeeIds },
      status: "APPROVED",
      startDate: { lte: monthEnd },
      endDate: { gte: monthStart },
    },
    select: { employeeId: true, startDate: true, endDate: true },
  });
  const leaveByEmployee = new Map<string, Set<string>>();
  for (const item of leave) {
    const set = leaveByEmployee.get(item.employeeId) ?? new Set<string>();
    for (const day of days) {
      const d = asDay(day);
      if (d >= item.startDate && d <= item.endDate) set.add(day);
    }
    leaveByEmployee.set(item.employeeId, set);
  }

  const rules = new Map<string, EmployeeRules>();
  for (const employeeId of employeeIds) {
    const a = availabilityByEmployee.get(employeeId);
    const onLeave = leaveByEmployee.get(employeeId) ?? new Set<string>();
    const unavailable = new Set((a?.unavailableDates ?? []).map(toYmd));
    rules.set(employeeId, {
      employeeId,
      eligibleForDepartment: true,
      maxMonthlyMinutes: a?.maxMonthlyMinutes ?? null,
      minRestMinutes: a?.minRestMinutes ?? 660,
      maxConsecutiveDays: a?.maxConsecutiveDays ?? 6,
      blockedDates: new Set([...onLeave, ...unavailable]),
      leaveDates: onLeave,
    });
  }

  const shifts = await scoped.shiftAssignment.findMany({
    where: { scheduleId },
    orderBy: { startsAt: "asc" },
  });
  const proposed: ProposedShift[] = shifts.map((s) => ({
    employeeId: s.employeeId,
    workDate: toYmd(s.workDate),
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    paidMinutes: s.paidMinutes,
  }));

  const requirements = await scoped.staffingRequirement.findMany({
    where: { departmentId: schedule.departmentId, shiftTemplate: { status: "ACTIVE" } },
  });

  return {
    schedule,
    timeZone,
    scheduleSeparationOfDuties: settings?.scheduleSeparationOfDuties ?? true,
    days,
    templates,
    templateById,
    employeeIds,
    jobTypeByEmployee,
    availabilityByEmployee,
    rules,
    shifts,
    proposed,
    requirements,
  };
}

function requirementRows(ctx: Awaited<ReturnType<typeof loadContext>>) {
  const rows: {
    workDate: string;
    shiftTemplateId: string;
    minHeadcount: number;
    maxHeadcount: number | null;
  }[] = [];
  for (const requirement of ctx.requirements) {
    for (const day of ctx.days) {
      if (requirement.weekday !== null && weekdayOf(day) !== requirement.weekday) continue;
      rows.push({
        workDate: day,
        shiftTemplateId: requirement.shiftTemplateId,
        minHeadcount: requirement.minHeadcount,
        maxHeadcount: requirement.maxHeadcount,
      });
    }
  }
  return rows;
}

/** Full read of a schedule: assignments, violations and coverage. */
export async function getSchedule(db: PrismaClient, ctx: TenantContext, scheduleId: string) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_VIEW);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const context = await loadContext(scoped, ctx.organizationId, scheduleId);
    const assignments = await scoped.shiftAssignment.findMany({
      where: { scheduleId },
      include: {
        employee: { select: { firstName: true, lastName: true, employeeNumber: true } },
        shiftTemplate: { select: { code: true, color: true, shiftType: true } },
      },
      orderBy: [{ workDate: "asc" }, { startsAt: "asc" }],
    });
    const violations: Violation[] = checkAssignments(context.proposed, context.rules);
    const coverage = computeCoverage(
      requirementRows(context),
      assignments.map((a) => ({ workDate: toYmd(a.workDate), shiftTemplateId: a.shiftTemplateId })),
    );
    return {
      schedule: context.schedule,
      assignments: assignments.map((a) => ({
        id: a.id,
        employeeId: a.employeeId,
        employeeName: `${a.employee.firstName} ${a.employee.lastName}`,
        employeeNumber: a.employee.employeeNumber,
        shiftTemplateId: a.shiftTemplateId,
        shiftCode: a.shiftTemplate.code,
        shiftColor: a.shiftTemplate.color,
        workDate: toYmd(a.workDate),
        startsAt: a.startsAt,
        endsAt: a.endsAt,
        paidMinutes: a.paidMinutes,
        locked: a.locked,
        source: a.source,
      })),
      violations,
      coverage,
      timeZone: context.timeZone,
      employeeIds: context.employeeIds,
    };
  });
}

const EDITABLE = new Set(["DRAFT", "RETURNED"]);

function assertEditable(status: string) {
  if (!EDITABLE.has(status)) {
    throw new AppError(
      "CONFLICT",
      "This schedule is not editable. Create a revision to change a submitted or published schedule.",
    );
  }
}

export async function addAssignment(
  db: PrismaClient,
  ctx: TenantContext,
  scheduleId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_EDIT_ASSIGNMENTS);
  const input = parseOrThrow(assignmentSchema, rawInput);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const context = await loadContext(scoped, ctx.organizationId, scheduleId);
    assertEditable(context.schedule.status);
    if (!context.days.includes(input.workDate)) {
      throw new AppError("VALIDATION_ERROR", "That date is outside this schedule's month.");
    }
    const template = context.templateById.get(input.shiftTemplateId);
    if (!template || template.status !== "ACTIVE")
      throw new AppError("VALIDATION_ERROR", "Choose an active shift template.");
    if (template.shiftType === "NON_WORKING")
      throw new AppError("VALIDATION_ERROR", "Non-working days cannot be assigned as shifts.");
    if (!context.employeeIds.includes(input.employeeId)) {
      throw new AppError("VALIDATION_ERROR", "This employee does not belong to the schedule's department.");
    }

    const timing = shiftTiming(template, input.workDate, context.timeZone);
    const candidate: ProposedShift = {
      employeeId: input.employeeId,
      workDate: input.workDate,
      startsAt: timing.startsAt,
      endsAt: timing.endsAt,
      paidMinutes: timing.paidMinutes,
    };
    // Validate the whole employee roster with the candidate added, so rest with
    // neighbouring days and the consecutive-day limit are checked too.
    const others = context.proposed.filter((s) => s.employeeId === input.employeeId);
    const before = checkAssignments(others, context.rules);
    const after = checkAssignments([...others, candidate], context.rules);
    const newProblems = after.filter(
      (v) => !before.some((b) => b.code === v.code && b.workDate === v.workDate),
    );
    if (newProblems.length > 0) {
      throw new AppError("CONFLICT", newProblems.map((v) => v.message).join(" "), {
        details: { violations: newProblems },
      });
    }

    const created = await scoped.shiftAssignment
      .create({
        data: {
          organizationId: ctx.organizationId,
          scheduleId,
          employeeId: input.employeeId,
          shiftTemplateId: input.shiftTemplateId,
          workDate: asDay(input.workDate),
          startsAt: timing.startsAt,
          endsAt: timing.endsAt,
          paidMinutes: timing.paidMinutes,
          source: "MANUAL",
        },
      })
      .catch((error: unknown) => {
        if ((error as { code?: string }).code === "P2002") {
          throw new AppError("CONFLICT", "This employee already has a shift that day.");
        }
        throw error;
      });
    await recordAudit(scoped, {
      action: "schedule.assignment_added",
      entityType: "schedule",
      entityId: scheduleId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { assignmentId: created.id, workDate: input.workDate, shiftCode: template.code },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return created;
  });
}

export async function removeAssignment(
  db: PrismaClient,
  ctx: TenantContext,
  assignmentId: string,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_EDIT_ASSIGNMENTS);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const assignment = await scoped.shiftAssignment.findFirst({
      where: { id: assignmentId },
      include: { schedule: { select: { status: true } } },
    });
    if (!assignment) throw new AppError("NOT_FOUND", "Assignment not found.");
    assertEditable(assignment.schedule.status);
    if (assignment.locked)
      throw new AppError("CONFLICT", "This assignment is locked. Unlock it before removing it.");
    await scoped.shiftAssignment.delete({ where: { id: assignmentId } });
    await recordAudit(scoped, {
      action: "schedule.assignment_removed",
      entityType: "schedule",
      entityId: assignment.scheduleId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { assignmentId, workDate: toYmd(assignment.workDate) },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
  });
}

export async function setAssignmentLock(
  db: PrismaClient,
  ctx: TenantContext,
  assignmentId: string,
  locked: boolean,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_LOCK_ASSIGNMENTS);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const assignment = await scoped.shiftAssignment.findFirst({
      where: { id: assignmentId },
      select: { id: true, scheduleId: true },
    });
    if (!assignment) throw new AppError("NOT_FOUND", "Assignment not found.");
    const updated = await scoped.shiftAssignment.update({ where: { id: assignmentId }, data: { locked } });
    await recordAudit(scoped, {
      action: locked ? "schedule.assignment_locked" : "schedule.assignment_unlocked",
      entityType: "schedule",
      entityId: assignment.scheduleId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { assignmentId },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Approval workflow: DRAFT/RETURNED -> PENDING_APPROVAL -> APPROVED -> PUBLISHED
// ---------------------------------------------------------------------------

async function recordApproval(
  scoped: Tx,
  organizationId: string,
  scheduleId: string,
  action: "SUBMITTED" | "APPROVED" | "RETURNED" | "PUBLISHED" | "REVISION_CREATED",
  actorUserId: string,
  comment?: string,
) {
  await scoped.scheduleApproval.create({
    data: { organizationId, scheduleId, action, actorUserId, comment },
  });
}

export async function submitSchedule(
  db: PrismaClient,
  ctx: TenantContext,
  scheduleId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_SUBMIT);
  const input = parseOrThrow(reasonSchema, rawInput ?? {});
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const context = await loadContext(scoped, ctx.organizationId, scheduleId);
    if (!EDITABLE.has(context.schedule.status))
      throw new AppError("CONFLICT", "Only draft or returned schedules can be submitted.");
    const violations = checkAssignments(context.proposed, context.rules);
    if (violations.length > 0) {
      throw new AppError("CONFLICT", "Fix the conflicts before submitting.", { details: { violations } });
    }
    const updated = await scoped.schedule.update({
      where: { id: scheduleId },
      data: { status: "PENDING_APPROVAL", submittedById: ctx.userId },
    });
    await recordApproval(scoped, ctx.organizationId, scheduleId, "SUBMITTED", ctx.userId, input.comment);
    await recordAudit(scoped, {
      action: "schedule.submitted",
      entityType: "schedule",
      entityId: scheduleId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: {},
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

export async function approveSchedule(
  db: PrismaClient,
  ctx: TenantContext,
  scheduleId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_APPROVE);
  const input = parseOrThrow(reasonSchema, rawInput ?? {});
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const context = await loadContext(scoped, ctx.organizationId, scheduleId);
    if (context.schedule.status !== "PENDING_APPROVAL")
      throw new AppError("CONFLICT", "Only submitted schedules can be approved.");
    if (context.scheduleSeparationOfDuties && context.schedule.submittedById === ctx.userId) {
      throw new AppError(
        "FORBIDDEN",
        "Separation of duties: the person who submitted this schedule cannot approve it.",
      );
    }
    const updated = await scoped.schedule.update({
      where: { id: scheduleId },
      data: { status: "APPROVED", approvedById: ctx.userId },
    });
    await recordApproval(scoped, ctx.organizationId, scheduleId, "APPROVED", ctx.userId, input.comment);
    await recordAudit(scoped, {
      action: "schedule.approved",
      entityType: "schedule",
      entityId: scheduleId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: {},
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

export async function returnSchedule(
  db: PrismaClient,
  ctx: TenantContext,
  scheduleId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_APPROVE);
  const input = parseOrThrow(reasonSchema, rawInput ?? {});
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const schedule = await scoped.schedule.findFirst({
      where: { id: scheduleId },
      select: { id: true, status: true },
    });
    if (!schedule) throw new AppError("NOT_FOUND", "Schedule not found.");
    if (schedule.status !== "PENDING_APPROVAL")
      throw new AppError("CONFLICT", "Only submitted schedules can be returned.");
    const updated = await scoped.schedule.update({ where: { id: scheduleId }, data: { status: "RETURNED" } });
    await recordApproval(scoped, ctx.organizationId, scheduleId, "RETURNED", ctx.userId, input.comment);
    await recordAudit(scoped, {
      action: "schedule.returned",
      entityType: "schedule",
      entityId: scheduleId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: {},
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

/** Publishing archives the previously published version of the same month. History is kept. */
export async function publishSchedule(
  db: PrismaClient,
  ctx: TenantContext,
  scheduleId: string,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_PUBLISH);
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const context = await loadContext(scoped, ctx.organizationId, scheduleId);
    if (context.schedule.status !== "APPROVED")
      throw new AppError("CONFLICT", "Only approved schedules can be published.");
    const violations = checkAssignments(context.proposed, context.rules);
    if (violations.length > 0)
      throw new AppError("CONFLICT", "The schedule has conflicts and cannot be published.", {
        details: { violations },
      });

    const { schedule } = context;
    await scoped.schedule.updateMany({
      where: {
        departmentId: schedule.departmentId,
        year: schedule.year,
        month: schedule.month,
        status: "PUBLISHED",
        NOT: { id: scheduleId },
      },
      data: { status: "ARCHIVED" },
    });
    const updated = await scoped.schedule.update({
      where: { id: scheduleId },
      data: { status: "PUBLISHED", publishedAt: new Date() },
    });
    await recordApproval(scoped, ctx.organizationId, scheduleId, "PUBLISHED", ctx.userId);
    await recordAudit(scoped, {
      action: "schedule.published",
      entityType: "schedule",
      entityId: scheduleId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { version: schedule.version, assignments: context.proposed.length },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

/** Creates the next version of a published schedule as a new draft. The published version is untouched. */
export async function createRevision(
  db: PrismaClient,
  ctx: TenantContext,
  scheduleId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_UPDATE);
  const input = parseOrThrow(reasonSchema, rawInput ?? {});
  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const source = await scoped.schedule.findFirst({
      where: { id: scheduleId },
      include: { assignments: true },
    });
    if (!source) throw new AppError("NOT_FOUND", "Schedule not found.");
    if (source.status !== "PUBLISHED" && source.status !== "ARCHIVED") {
      throw new AppError("CONFLICT", "Only published or archived schedules can be revised.");
    }
    const latest = await scoped.schedule.findFirst({
      where: { departmentId: source.departmentId, year: source.year, month: source.month },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    const revision = await scoped.schedule.create({
      data: {
        organizationId: ctx.organizationId,
        departmentId: source.departmentId,
        year: source.year,
        month: source.month,
        version: (latest?.version ?? source.version) + 1,
        status: "DRAFT",
        createdById: ctx.userId,
      },
    });
    if (source.assignments.length > 0) {
      await scoped.shiftAssignment.createMany({
        data: source.assignments.map((a) => ({
          organizationId: ctx.organizationId,
          scheduleId: revision.id,
          employeeId: a.employeeId,
          shiftTemplateId: a.shiftTemplateId,
          workDate: a.workDate,
          startsAt: a.startsAt,
          endsAt: a.endsAt,
          paidMinutes: a.paidMinutes,
          locked: a.locked,
          source: a.source,
        })),
      });
    }
    await recordApproval(
      scoped,
      ctx.organizationId,
      revision.id,
      "REVISION_CREATED",
      ctx.userId,
      input.comment,
    );
    await recordAudit(scoped, {
      action: "schedule.revision_created",
      entityType: "schedule",
      entityId: revision.id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { fromScheduleId: scheduleId, version: revision.version },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return revision;
  });
}

// ---------------------------------------------------------------------------
// Generation (solver proposal). Never approves; the result is a draft.
// ---------------------------------------------------------------------------

export async function generateProposal(
  db: PrismaClient,
  ctx: TenantContext,
  scheduleId: string,
  options: { weights?: Record<string, number>; timeLimitSeconds?: number } = {},
  deps: { solver?: SolverFetch; meta?: RequestMeta } = {},
) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_GENERATE);
  const scoped = tenantDb(db, ctx);

  // Read and build the problem in one transaction, then solve outside it (no open transaction during the solve).
  const prepared = await scoped.$transaction(async (tx) => {
    const context = await loadContext(tx, ctx.organizationId, scheduleId);
    assertEditable(context.schedule.status);
    const lockedRows = await tx.shiftAssignment.findMany({ where: { scheduleId, locked: true } });
    const problem: SolverProblem = {
      year: context.schedule.year,
      month: context.schedule.month,
      days: context.days.map((date) => ({ date, weekday: weekdayOf(date) })),
      templates: context.templates
        .filter((t) => t.status === "ACTIVE" && t.shiftType !== "NON_WORKING")
        .map((t) => {
          const start = parseHHMM(t.startTime);
          const span = shiftTiming(t, context.days[0]!, context.timeZone).spanMinutes;
          return {
            id: t.id,
            shiftType: t.shiftType,
            startMinute: start,
            endMinute: start + span,
            spanMinutes: span,
            paidMinutes: Math.max(0, span - t.breakMinutes + t.paidBreakMinutes),
          };
        }),
      employees: context.employeeIds.map((employeeId) => {
        const rule = context.rules.get(employeeId)!;
        const a = context.availabilityByEmployee.get(employeeId);
        return {
          id: employeeId,
          eligible: true,
          jobTypeId: context.jobTypeByEmployee.get(employeeId) ?? null,
          blockedDays: [...rule.blockedDates],
          minRestMinutes: rule.minRestMinutes,
          maxConsecutiveDays: rule.maxConsecutiveDays,
          maxMonthlyMinutes: rule.maxMonthlyMinutes,
          preferredWeekdays: a?.preferredWeekdays ?? [],
        };
      }),
      requirements: context.requirements.flatMap((r) =>
        context.days
          .filter((day) => r.weekday === null || weekdayOf(day) === r.weekday)
          .map((day) => ({
            date: day,
            templateId: r.shiftTemplateId,
            min: r.minHeadcount,
            max: r.maxHeadcount,
            jobTypeId: r.jobTypeId,
          })),
      ),
      locked: lockedRows.map((l) => ({
        employeeId: l.employeeId,
        date: toYmd(l.workDate),
        templateId: l.shiftTemplateId,
      })),
      weights: options.weights,
      timeLimitSeconds: options.timeLimitSeconds ?? 20,
    };
    return { context, problem, lockedRows };
  });

  const started = Date.now();
  const result = await solveRoster(prepared.problem, deps.solver);
  const solvedOk = result.status === "OPTIMAL" || result.status === "FEASIBLE";

  return scoped.$transaction(async (tx) => {
    const job = await tx.scheduleGenerationJob.create({
      data: {
        organizationId: ctx.organizationId,
        scheduleId,
        requestedById: ctx.userId,
        status: solvedOk ? "COMPLETED" : result.status === "INFEASIBLE" ? "INFEASIBLE" : "FAILED",
        summary: {
          solverStatus: result.status,
          shortages: result.shortages.length,
          objective: result.objective,
          message: result.message,
        },
        result: JSON.parse(JSON.stringify(result)),
        durationMs: Date.now() - started,
      },
    });
    if (!solvedOk) {
      await recordAudit(tx, {
        action: "schedule.generation_infeasible",
        entityType: "schedule",
        entityId: scheduleId,
        organizationId: ctx.organizationId,
        actorUserId: ctx.userId,
        metadata: { jobId: job.id, solverStatus: result.status },
        ipAddress: deps.meta?.ipAddress,
        userAgent: deps.meta?.userAgent,
      });
      return {
        job,
        proposal: null,
        violations: [] as Violation[],
        infeasible: true,
        message: result.message,
      };
    }

    // Replace unlocked assignments with the proposal, then validate the result before saving it.
    const lockedKeys = new Set(
      prepared.lockedRows.map((l) => `${l.employeeId}|${toYmd(l.workDate)}|${l.shiftTemplateId}`),
    );
    const timeZone = prepared.context.timeZone;
    const templateById = prepared.context.templateById;
    const proposedShifts: ProposedShift[] = [];
    const rows = result.assignments.map((a) => {
      const template = templateById.get(a.templateId)!;
      const timing = shiftTiming(template, a.date, timeZone);
      proposedShifts.push({
        employeeId: a.employeeId,
        workDate: a.date,
        startsAt: timing.startsAt,
        endsAt: timing.endsAt,
        paidMinutes: timing.paidMinutes,
      });
      return { ...a, timing, locked: lockedKeys.has(`${a.employeeId}|${a.date}|${a.templateId}`) };
    });
    const lockedShifts = prepared.lockedRows.map((l) => ({
      employeeId: l.employeeId,
      workDate: toYmd(l.workDate),
      startsAt: l.startsAt,
      endsAt: l.endsAt,
      paidMinutes: l.paidMinutes,
    }));
    const violations = checkAssignments(
      [
        ...proposedShifts.filter(
          (p) => !lockedShifts.some((l) => l.employeeId === p.employeeId && l.workDate === p.workDate),
        ),
        ...lockedShifts,
      ],
      prepared.context.rules,
    );
    if (violations.length > 0) {
      await tx.scheduleGenerationJob.update({
        where: { id: job.id },
        data: { status: "FAILED", summary: { ...(job.summary as object), reason: "validation" } },
      });
      return {
        job,
        proposal: null,
        violations,
        infeasible: false,
        message: "The proposal failed validation and was not saved.",
      };
    }

    await tx.shiftAssignment.deleteMany({ where: { scheduleId, locked: false } });
    const toCreate = rows.filter((r) => !r.locked);
    if (toCreate.length > 0) {
      await tx.shiftAssignment.createMany({
        data: toCreate.map((r) => ({
          organizationId: ctx.organizationId,
          scheduleId,
          employeeId: r.employeeId,
          shiftTemplateId: r.templateId,
          workDate: asDay(r.date),
          startsAt: r.timing.startsAt,
          endsAt: r.timing.endsAt,
          paidMinutes: r.timing.paidMinutes,
          source: "GENERATED",
        })),
      });
    }
    await recordAudit(tx, {
      action: "schedule.generated",
      entityType: "schedule",
      entityId: scheduleId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { jobId: job.id, proposed: toCreate.length, solverStatus: result.status },
      ipAddress: deps.meta?.ipAddress,
      userAgent: deps.meta?.userAgent,
    });
    // Status stays DRAFT: a proposal is never approved automatically.
    return { job, proposal: result, violations: [] as Violation[], infeasible: false, message: null };
  });
}

/**
 * Employee portal: the caller's own shifts in one month, from PUBLISHED schedules only.
 * Drafts, submitted and approved-but-unpublished versions are never shown.
 */
export async function listMySchedule(db: PrismaClient, ctx: TenantContext, year: number, month: number) {
  const scoped = tenantDb(db, ctx);
  const employee = await scoped.employee.findFirst({
    where: { membershipId: ctx.membershipId },
    select: { id: true, archivedAt: true },
  });
  if (!employee || employee.archivedAt) return { shifts: [], totalPaidMinutes: 0, daysOff: [] as string[] };
  const days = monthDays(year, month);
  const shifts = await scoped.shiftAssignment.findMany({
    where: { employeeId: employee.id, schedule: { status: "PUBLISHED", year, month } },
    include: {
      schedule: { select: { version: true, department: { select: { name: true } } } },
      shiftTemplate: { select: { name: true, code: true, shiftType: true } },
    },
    orderBy: { startsAt: "asc" },
  });
  const worked = new Set(shifts.map((s) => toYmd(s.workDate)));
  return {
    shifts: shifts.map((s) => ({
      workDate: toYmd(s.workDate),
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      paidMinutes: s.paidMinutes,
      shiftName: s.shiftTemplate.name,
      shiftType: s.shiftTemplate.shiftType,
      department: s.schedule.department.name,
      version: s.schedule.version,
    })),
    totalPaidMinutes: shifts.reduce((sum, s) => sum + s.paidMinutes, 0),
    daysOff: days.filter((d) => !worked.has(d)),
  };
}

/** Leave requests for the month view and the approval queue. */
export async function listLeaveRequests(db: PrismaClient, ctx: TenantContext) {
  assertTenantPermission(ctx, PERMISSIONS.SCHEDULES_VIEW);
  return tenantDb(db, ctx).leaveRequest.findMany({
    include: { employee: { select: { firstName: true, lastName: true, employeeNumber: true } } },
    orderBy: [{ status: "asc" }, { startDate: "desc" }],
    take: 200,
  });
}
