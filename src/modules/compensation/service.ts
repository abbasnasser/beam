import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import type { RequestMeta } from "@/lib/auth/types";
import { AppError } from "@/lib/errors/app-error";
import {
  calculateComponent,
  formulaVariables,
  validateRule,
  type CalculationInputs,
  type CalculationRule,
  type RuleCondition,
} from "@/lib/calculation/calculate";
import { assertTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { tenantDb, type TenantContext } from "@/lib/tenancy";
import { parseOrThrow } from "@/lib/validation";

import {
  assignComponentSchema,
  createComponentSchema,
  createRuleSchema,
  endAssignmentSchema,
  previewSchema,
  recordSalarySchema,
  updateCompensationSettingsSchema,
  updateComponentSchema,
} from "./schemas";

type TenantTx = Parameters<Parameters<ReturnType<typeof tenantDb>["$transaction"]>[0]>[0];

/**
 * Compensation rules, in one place:
 * - Amounts are Prisma.Decimal end to end. Nothing is parsed as a JS number for money.
 * - Salary history is append-only: a change closes the open profile the day before the new one starts.
 * - Amounts never go into EmployeeEvent rows or audit metadata. Events record that something changed.
 * - Reads of amounts require compensation:view. History requires compensation:view_history.
 */

const toDay = (date: Date): string => date.toISOString().slice(0, 10);
const dayBefore = (date: Date): Date => new Date(date.getTime() - 24 * 60 * 60 * 1000);
const dec = (value: string | number | Prisma.Decimal) => new Prisma.Decimal(value);

async function loadEmployee(scoped: TenantTx, id: string) {
  const employee = await scoped.employee.findFirst({
    where: { id },
    select: { id: true, hireDate: true, archivedAt: true, employmentStatus: true, terminationDate: true },
  });
  if (!employee) throw new AppError("NOT_FOUND", "Employee not found.");
  if (employee.archivedAt) throw new AppError("CONFLICT", "Archived employees cannot be changed.");
  return employee;
}

async function workforceSettings(scoped: TenantTx) {
  const settings = await scoped.organizationSettings.findFirst({
    select: {
      availableCurrencies: true,
      enabledSalaryTypes: true,
      standardMonthlyHours: true,
      standardDailyHours: true,
    },
  });
  if (!settings) throw new AppError("NOT_FOUND", "Organization settings not found.");
  return settings;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function getEmployeeCompensation(db: PrismaClient, ctx: TenantContext, employeeId: string) {
  assertTenantPermission(ctx, PERMISSIONS.COMPENSATION_VIEW);
  const scoped = tenantDb(db, ctx);
  const profiles = await scoped.compensationProfile.findMany({
    where: { employeeId },
    orderBy: { effectiveFrom: "desc" },
  });
  const current = profiles.find((profile) => profile.effectiveUntil === null) ?? null;
  const assignments = await scoped.employeeCompensationAssignment.findMany({
    where: { employeeId, effectiveUntil: null },
    include: { component: { select: { id: true, name: true, code: true, componentType: true } } },
    orderBy: { effectiveFrom: "desc" },
  });
  return { current, history: profiles, assignments };
}

export async function listCompensationComponents(db: PrismaClient, ctx: TenantContext) {
  assertTenantPermission(ctx, PERMISSIONS.COMPENSATION_VIEW);
  return tenantDb(db, ctx).compensationComponent.findMany({
    include: { rules: { orderBy: { priority: "asc" } } },
    orderBy: [{ status: "asc" }, { name: "asc" }],
  });
}

export async function getCompensationSettings(db: PrismaClient, ctx: TenantContext) {
  assertTenantPermission(ctx, PERMISSIONS.COMPENSATION_VIEW);
  return tenantDb(db, ctx).$transaction((scoped) => workforceSettings(scoped));
}

// ---------------------------------------------------------------------------
// Salary profiles (salary history)
// ---------------------------------------------------------------------------

export async function recordSalary(
  db: PrismaClient,
  ctx: TenantContext,
  employeeId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  const input = parseOrThrow(recordSalarySchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const employee = await loadEmployee(scoped, employeeId);
    const latest = await scoped.compensationProfile.findFirst({
      where: { employeeId },
      orderBy: { effectiveFrom: "desc" },
    });
    // The first salary needs create; any later change needs update.
    assertTenantPermission(ctx, latest ? PERMISSIONS.COMPENSATION_UPDATE : PERMISSIONS.COMPENSATION_CREATE);

    const settings = await workforceSettings(scoped);
    if (!settings.enabledSalaryTypes.includes(input.salaryType)) {
      throw new AppError("VALIDATION_ERROR", "That salary type is not enabled for this organization.");
    }
    if (!settings.availableCurrencies.includes(input.currency)) {
      throw new AppError("VALIDATION_ERROR", "That currency is not available for this organization.");
    }
    if (input.effectiveFrom.getTime() < employee.hireDate.getTime()) {
      throw new AppError("VALIDATION_ERROR", "A salary cannot start before the hire date.");
    }
    if (latest && input.effectiveFrom.getTime() <= latest.effectiveFrom.getTime()) {
      throw new AppError(
        "CONFLICT",
        `A salary change must start after ${toDay(latest.effectiveFrom)}, the start of the current salary.`,
      );
    }

    if (latest && latest.effectiveUntil === null) {
      await scoped.compensationProfile.update({
        where: { id: latest.id },
        data: { effectiveUntil: dayBefore(input.effectiveFrom) },
      });
    }

    const created = await scoped.compensationProfile.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId,
        salaryType: input.salaryType,
        baseAmount: dec(input.baseAmount),
        currency: input.currency,
        effectiveFrom: input.effectiveFrom,
        status: "ACTIVE",
      },
    });

    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId,
        type: "COMPENSATION_CHANGED",
        effectiveAt: input.effectiveFrom,
        actorUserId: ctx.userId,
        metadata: { kind: latest ? "salary_changed" : "salary_set" },
      },
    });

    // The audit entry records that a salary changed, never the amount.
    await recordAudit(scoped, {
      action: latest ? "compensation.salary_changed" : "compensation.salary_set",
      entityType: "employee",
      entityId: employeeId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { profileId: created.id },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return created;
  });
}

// ---------------------------------------------------------------------------
// Components and formula rules
// ---------------------------------------------------------------------------

export async function createCompensationComponent(
  db: PrismaClient,
  ctx: TenantContext,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.COMPENSATION_CREATE);
  const input = parseOrThrow(createComponentSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const settings = await workforceSettings(scoped);
    if (!settings.availableCurrencies.includes(input.currency)) {
      throw new AppError("VALIDATION_ERROR", "That currency is not available for this organization.");
    }
    const taken = await scoped.compensationComponent.findFirst({
      where: { code: input.code },
      select: { id: true },
    });
    if (taken) throw new AppError("CONFLICT", "A component with this code already exists.");

    const created = await scoped.compensationComponent.create({
      data: {
        organizationId: ctx.organizationId,
        name: input.name,
        code: input.code,
        description: input.description,
        componentType: input.componentType,
        calculationMethod: input.calculationMethod,
        defaultValue: dec(input.defaultValue),
        currency: input.currency,
        taxable: input.taxable,
        allowMethodOverride: input.allowMethodOverride,
      },
    });
    await recordAudit(scoped, {
      action: "compensation.component_created",
      entityType: "compensation_component",
      entityId: created.id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { code: created.code, calculationMethod: created.calculationMethod },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return created;
  });
}

/** The code and calculation method are fixed after creation, so history stays meaningful. */
export async function updateCompensationComponent(
  db: PrismaClient,
  ctx: TenantContext,
  id: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.COMPENSATION_UPDATE);
  const input = parseOrThrow(updateComponentSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const component = await scoped.compensationComponent.findFirst({ where: { id } });
    if (!component) throw new AppError("NOT_FOUND", "Component not found.");
    if (input.allowMethodOverride && component.calculationMethod === "FORMULA") {
      throw new AppError("VALIDATION_ERROR", "A formula component cannot allow a method override.");
    }
    const updated = await scoped.compensationComponent.update({
      where: { id },
      data: {
        name: input.name,
        description: input.description,
        defaultValue: dec(input.defaultValue),
        taxable: input.taxable,
        allowMethodOverride: input.allowMethodOverride,
        status: input.status,
      },
    });
    await recordAudit(scoped, {
      action: "compensation.component_updated",
      entityType: "compensation_component",
      entityId: id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { status: input.status },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

export async function createCompensationRule(
  db: PrismaClient,
  ctx: TenantContext,
  componentId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.COMPENSATION_MANAGE_RULES);
  const input = parseOrThrow(createRuleSchema, rawInput);

  const problem = validateRule(input.formula, input.conditions as RuleCondition[]);
  if (problem) throw new AppError("VALIDATION_ERROR", problem, { details: { formula: problem } });

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const component = await scoped.compensationComponent.findFirst({ where: { id: componentId } });
    if (!component) throw new AppError("NOT_FOUND", "Component not found.");
    if (component.calculationMethod !== "FORMULA") {
      throw new AppError("VALIDATION_ERROR", "Rules can only be added to a formula component.");
    }
    const created = await scoped.compensationRule.create({
      data: {
        organizationId: ctx.organizationId,
        componentId,
        name: input.name,
        formula: input.formula,
        inputVariables: formulaVariables(input.formula),
        conditions: input.conditions,
        roundingMode: input.roundingMode,
        roundingScale: input.roundingScale,
        priority: input.priority,
        effectiveFrom: input.effectiveFrom,
        status: "ACTIVE",
      },
    });
    await recordAudit(scoped, {
      action: "compensation.rule_created",
      entityType: "compensation_component",
      entityId: componentId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { ruleId: created.id, priority: created.priority },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return created;
  });
}

// ---------------------------------------------------------------------------
// Employee assignments
// ---------------------------------------------------------------------------

export async function assignCompensationComponent(
  db: PrismaClient,
  ctx: TenantContext,
  employeeId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.COMPENSATION_UPDATE);
  const input = parseOrThrow(assignComponentSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const employee = await loadEmployee(scoped, employeeId);
    const component = await scoped.compensationComponent.findFirst({ where: { id: input.componentId } });
    if (!component) throw new AppError("NOT_FOUND", "Component not found.");
    if (component.status !== "ACTIVE")
      throw new AppError("CONFLICT", "Inactive components cannot be assigned.");
    if (input.effectiveFrom.getTime() < employee.hireDate.getTime()) {
      throw new AppError("VALIDATION_ERROR", "An assignment cannot start before the hire date.");
    }

    // A method override is allowed only when the component permits it.
    if (input.calculationMethodOverride && input.calculationMethodOverride !== component.calculationMethod) {
      if (!component.allowMethodOverride) {
        throw new AppError("VALIDATION_ERROR", "This component does not allow a method override.");
      }
      if (input.calculationMethodOverride === "FORMULA") {
        throw new AppError("VALIDATION_ERROR", "A formula cannot be used as an override.");
      }
    }

    // Periods for one component must not overlap. An open period blocks new ones until it is ended.
    const existing = await scoped.employeeCompensationAssignment.findMany({
      where: { employeeId, componentId: component.id },
      select: { id: true, effectiveFrom: true, effectiveUntil: true },
    });
    const overlapping = existing.find((row) =>
      row.effectiveUntil === null ? true : row.effectiveUntil.getTime() >= input.effectiveFrom.getTime(),
    );
    if (overlapping) {
      throw new AppError(
        "CONFLICT",
        "This component already has an assignment that overlaps this period. End it first.",
      );
    }

    const created = await scoped.employeeCompensationAssignment.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId,
        componentId: component.id,
        assignedValue: dec(input.assignedValue),
        calculationMethodOverride: input.calculationMethodOverride ?? null,
        effectiveFrom: input.effectiveFrom,
        status: "ACTIVE",
      },
    });
    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId,
        type: "COMPONENT_ASSIGNED",
        effectiveAt: input.effectiveFrom,
        actorUserId: ctx.userId,
        metadata: { componentCode: component.code },
      },
    });
    await recordAudit(scoped, {
      action: "compensation.component_assigned",
      entityType: "employee",
      entityId: employeeId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { componentCode: component.code, assignmentId: created.id },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return created;
  });
}

export async function endCompensationAssignment(
  db: PrismaClient,
  ctx: TenantContext,
  assignmentId: string,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.COMPENSATION_UPDATE);
  const input = parseOrThrow(endAssignmentSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const assignment = await scoped.employeeCompensationAssignment.findFirst({
      where: { id: assignmentId },
      include: { component: { select: { code: true } } },
    });
    if (!assignment) throw new AppError("NOT_FOUND", "Assignment not found.");
    if (assignment.effectiveUntil) throw new AppError("CONFLICT", "This assignment has already ended.");
    if (input.effectiveUntil.getTime() < assignment.effectiveFrom.getTime()) {
      throw new AppError("VALIDATION_ERROR", "The end date cannot be before the start date.");
    }
    const updated = await scoped.employeeCompensationAssignment.update({
      where: { id: assignmentId },
      data: { effectiveUntil: input.effectiveUntil },
    });
    await scoped.employeeEvent.create({
      data: {
        organizationId: ctx.organizationId,
        employeeId: assignment.employeeId,
        type: "COMPONENT_ENDED",
        effectiveAt: input.effectiveUntil,
        actorUserId: ctx.userId,
        metadata: { componentCode: assignment.component.code },
      },
    });
    await recordAudit(scoped, {
      action: "compensation.component_ended",
      entityType: "employee",
      entityId: assignment.employeeId,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { componentCode: assignment.component.code, assignmentId },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Preview: computes an amount without saving anything.
// ---------------------------------------------------------------------------

export async function previewCompensation(
  db: PrismaClient,
  ctx: TenantContext,
  employeeId: string,
  rawInput: unknown,
) {
  assertTenantPermission(ctx, PERMISSIONS.COMPENSATION_MANAGE_RULES);
  const input = parseOrThrow(previewSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const employee = await scoped.employee.findFirst({ where: { id: employeeId }, select: { id: true } });
    if (!employee) throw new AppError("NOT_FOUND", "Employee not found.");

    const profile = await scoped.compensationProfile.findFirst({
      where: {
        employeeId,
        effectiveFrom: { lte: input.date },
        OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: input.date } }],
      },
    });
    if (!profile) throw new AppError("VALIDATION_ERROR", "No salary is recorded for that date.");

    const component = await scoped.compensationComponent.findFirst({
      where: { id: input.componentId },
      include: { rules: { where: { status: "ACTIVE" } } },
    });
    if (!component) throw new AppError("NOT_FOUND", "Component not found.");

    const assignment = await scoped.employeeCompensationAssignment.findFirst({
      where: {
        employeeId,
        componentId: component.id,
        effectiveFrom: { lte: input.date },
        OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: input.date } }],
      },
    });
    if (!assignment) throw new AppError("VALIDATION_ERROR", "The component is not assigned on that date.");

    const settings = await workforceSettings(scoped);
    const monthly = profile.baseAmount;
    const hourlyRate = input.hourlyRate
      ? dec(input.hourlyRate)
      : monthly.dividedBy(settings.standardMonthlyHours);
    const dailyRate = input.dailyRate ? dec(input.dailyRate) : hourlyRate.times(settings.standardDailyHours);

    const inputs: CalculationInputs = {
      baseAmount: monthly,
      hourlyRate,
      dailyRate,
      hours: input.hours !== undefined ? dec(input.hours) : undefined,
      overtimeHours: input.overtimeHours !== undefined ? dec(input.overtimeHours) : undefined,
      days: input.days !== undefined ? dec(input.days) : undefined,
    };

    const rules: CalculationRule[] = component.rules.map((rule) => ({
      id: rule.id,
      name: rule.name,
      formula: rule.formula,
      conditions: rule.conditions as unknown as RuleCondition[],
      roundingMode: rule.roundingMode,
      roundingScale: rule.roundingScale,
      priority: rule.priority,
    }));

    try {
      const result = calculateComponent(
        {
          id: component.id,
          calculationMethod: component.calculationMethod,
          defaultValue: component.defaultValue,
          rules,
        },
        {
          assignedValue: assignment.assignedValue,
          calculationMethodOverride: assignment.calculationMethodOverride,
        },
        inputs,
      );
      return {
        amount: result.amount.toFixed(2),
        currency: component.currency,
        method: result.method,
        ruleName: result.ruleName ?? null,
      };
    } catch (error) {
      throw new AppError(
        "VALIDATION_ERROR",
        error instanceof Error ? error.message : "The preview could not be calculated.",
      );
    }
  });
}

// ---------------------------------------------------------------------------
// Compensation settings (organization defaults)
// ---------------------------------------------------------------------------

export async function updateCompensationSettings(
  db: PrismaClient,
  ctx: TenantContext,
  rawInput: unknown,
  meta?: RequestMeta,
) {
  assertTenantPermission(ctx, PERMISSIONS.SETTINGS_UPDATE);
  const input = parseOrThrow(updateCompensationSettingsSchema, rawInput);

  return tenantDb(db, ctx).$transaction(async (scoped) => {
    const before = await scoped.organizationSettings.findFirst({ select: { id: true } });
    if (!before) throw new AppError("NOT_FOUND", "Organization settings not found.");
    const updated = await scoped.organizationSettings.update({
      where: { id: before.id },
      data: {
        availableCurrencies: input.availableCurrencies,
        enabledSalaryTypes: input.enabledSalaryTypes,
        standardMonthlyHours: dec(input.standardMonthlyHours),
        standardDailyHours: dec(input.standardDailyHours),
      },
    });
    await recordAudit(scoped, {
      action: "compensation.settings_updated",
      entityType: "organization_settings",
      entityId: before.id,
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      metadata: { currencies: input.availableCurrencies.length, salaryTypes: input.enabledSalaryTypes },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });
    return updated;
  });
}
