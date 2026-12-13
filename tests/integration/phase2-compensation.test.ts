/**
 * Phase 2 compensation tests (service layer, real PostgreSQL): salary history,
 * component defaults and employee overrides, overlap rejection, formula
 * validation, preview, tenant isolation, RBAC and the no-amounts-in-events rule.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db/create-client";
import { AppError } from "@/lib/errors/app-error";
import { resolveTenantContext, type TenantContext } from "@/lib/tenancy";
import {
  assignCompensationComponent,
  createCompensationComponent,
  createCompensationRule,
  endCompensationAssignment,
  getEmployeeCompensation,
  previewCompensation,
  recordSalary,
  updateCompensationSettings,
} from "@/modules/compensation/service";
import { createEmployee } from "@/modules/workforce/service";
import { provisionOrganization } from "@/server/services/provision-organization";

import {
  addMember,
  createSuperAdmin,
  createUser,
  principal,
  randomPassword,
  uniqueSuffix,
} from "../support/fixtures";

let db: PrismaClient;

beforeAll(() => {
  db = createPrismaClient({ connectionString: process.env.DATABASE_URL! });
});

afterAll(async () => {
  await db.$disconnect();
});

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((error) => error instanceof AppError && error.code === code);
}

async function setupOrg() {
  const superAdmin = await createSuperAdmin(db);
  const suffix = uniqueSuffix();
  const provisioned = await provisionOrganization(
    await principal(db, superAdmin.id),
    {
      name: `Clinic ${suffix}`,
      admin: { name: `Admin ${suffix}`, email: `admin-${suffix}@example.test`, password: randomPassword() },
    },
    { db },
  );
  const adminCtx = await resolveTenantContext(
    db,
    await principal(db, provisioned.adminUserId),
    provisioned.slug,
  );
  const staff = await createUser(db, { name: `Staff ${suffix}` });
  await addMember(db, provisioned.organizationId, staff.id, "STAFF");
  const staffCtx = await resolveTenantContext(db, await principal(db, staff.id), provisioned.slug);
  await updateCompensationSettings(db, adminCtx, {
    availableCurrencies: "USD,EUR",
    enabledSalaryTypes: ["MONTHLY", "HOURLY"],
    standardMonthlyHours: 160,
    standardDailyHours: 8,
  });
  return { organizationId: provisioned.organizationId, adminCtx, staffCtx };
}

const employeeInput = (overrides: Record<string, unknown> = {}) => ({
  firstName: "Layla",
  lastName: "Haddad",
  dateOfBirth: "1990-05-01",
  phone: "+961 70 123456",
  email: `emp-${uniqueSuffix()}@example.test`,
  hireDate: "2020-01-01",
  employmentType: "FULL_TIME",
  ...overrides,
});

async function newComponent(ctx: TenantContext, overrides: Record<string, unknown> = {}) {
  return createCompensationComponent(db, ctx, {
    name: "Night allowance",
    code: `NIGHT${uniqueSuffix().slice(0, 4).toUpperCase()}`,
    componentType: "ALLOWANCE",
    calculationMethod: "FIXED_AMOUNT",
    defaultValue: "100",
    currency: "USD",
    ...overrides,
  });
}

describe("Salary history", () => {
  it("a change closes the previous salary the day before the new one starts", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());

    await recordSalary(db, adminCtx, employee.id, {
      salaryType: "MONTHLY",
      baseAmount: "900",
      currency: "USD",
      effectiveFrom: "2020-01-01",
    });
    await recordSalary(db, adminCtx, employee.id, {
      salaryType: "MONTHLY",
      baseAmount: "1000",
      currency: "USD",
      effectiveFrom: "2021-01-01",
    });

    const result = await getEmployeeCompensation(db, adminCtx, employee.id);
    expect(result.current?.baseAmount.toString()).toBe("1000");
    expect(result.history).toHaveLength(2);
    const previous = result.history.find((row) => row.baseAmount.toString() === "900");
    expect(previous?.effectiveUntil?.toISOString().slice(0, 10)).toBe("2020-12-31");
  });

  it("rejects a change that does not start after the current salary, and a start before hire", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());
    await recordSalary(db, adminCtx, employee.id, {
      salaryType: "MONTHLY",
      baseAmount: "900",
      currency: "USD",
      effectiveFrom: "2020-06-01",
    });

    await expectAppError(
      recordSalary(db, adminCtx, employee.id, {
        salaryType: "MONTHLY",
        baseAmount: "950",
        currency: "USD",
        effectiveFrom: "2020-06-01",
      }),
      "CONFLICT",
    );
    await expectAppError(
      recordSalary(db, adminCtx, employee.id, {
        salaryType: "MONTHLY",
        baseAmount: "950",
        currency: "USD",
        effectiveFrom: "2019-01-01",
      }),
      "VALIDATION_ERROR",
    );
  });

  it("rejects salary types and currencies the organization has not enabled", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());
    await expectAppError(
      recordSalary(db, adminCtx, employee.id, {
        salaryType: "DAILY",
        baseAmount: "50",
        currency: "USD",
        effectiveFrom: "2020-01-01",
      }),
      "VALIDATION_ERROR",
    );
    await expectAppError(
      recordSalary(db, adminCtx, employee.id, {
        salaryType: "MONTHLY",
        baseAmount: "50",
        currency: "GBP",
        effectiveFrom: "2020-01-01",
      }),
      "VALIDATION_ERROR",
    );
  });
});

describe("Components and overrides", () => {
  it("an employee override does not change the component default", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());
    const component = await newComponent(adminCtx, { defaultValue: "100" });

    await assignCompensationComponent(db, adminCtx, employee.id, {
      componentId: component.id,
      assignedValue: "250",
      effectiveFrom: "2020-01-01",
    });

    const stored = await db.compensationComponent.findUniqueOrThrow({ where: { id: component.id } });
    expect(stored.defaultValue.toString()).toBe("100");
    const assignments = (await getEmployeeCompensation(db, adminCtx, employee.id)).assignments;
    expect(assignments[0]?.assignedValue.toString()).toBe("250");
  });

  it("rejects a method override unless the component allows it", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());
    const locked = await newComponent(adminCtx, { allowMethodOverride: false });
    await expectAppError(
      assignCompensationComponent(db, adminCtx, employee.id, {
        componentId: locked.id,
        assignedValue: "10",
        calculationMethodOverride: "PERCENTAGE",
        effectiveFrom: "2020-01-01",
      }),
      "VALIDATION_ERROR",
    );

    const open = await newComponent(adminCtx, { allowMethodOverride: true });
    const assignment = await assignCompensationComponent(db, adminCtx, employee.id, {
      componentId: open.id,
      assignedValue: "10",
      calculationMethodOverride: "PERCENTAGE",
      effectiveFrom: "2020-01-01",
    });
    expect(assignment.calculationMethodOverride).toBe("PERCENTAGE");
  });

  it("rejects overlapping assignments for the same component, and allows them after the first ends", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());
    const component = await newComponent(adminCtx);

    const first = await assignCompensationComponent(db, adminCtx, employee.id, {
      componentId: component.id,
      assignedValue: "100",
      effectiveFrom: "2020-01-01",
    });
    await expectAppError(
      assignCompensationComponent(db, adminCtx, employee.id, {
        componentId: component.id,
        assignedValue: "120",
        effectiveFrom: "2021-01-01",
      }),
      "CONFLICT",
    );

    await endCompensationAssignment(db, adminCtx, first.id, { effectiveUntil: "2020-12-31" });
    await expect(
      assignCompensationComponent(db, adminCtx, employee.id, {
        componentId: component.id,
        assignedValue: "120",
        effectiveFrom: "2021-01-01",
      }),
    ).resolves.toBeDefined();
  });
});

describe("Formula rules and preview", () => {
  it("rejects invalid formulas, unknown variables and rules on non-formula components", async () => {
    const { adminCtx } = await setupOrg();
    const formula = await createCompensationComponent(db, adminCtx, {
      name: "Commission",
      code: `COMM${uniqueSuffix().slice(0, 4).toUpperCase()}`,
      componentType: "ALLOWANCE",
      calculationMethod: "FORMULA",
      defaultValue: "0",
      currency: "USD",
    });
    const fixed = await newComponent(adminCtx);

    await expectAppError(
      createCompensationRule(db, adminCtx, formula.id, {
        name: "Bad",
        formula: "base_amount * ",
        effectiveFrom: "2020-01-01",
      }),
      "VALIDATION_ERROR",
    );
    await expectAppError(
      createCompensationRule(db, adminCtx, formula.id, {
        name: "Bad",
        formula: "eval(base_amount)",
        effectiveFrom: "2020-01-01",
      }),
      "VALIDATION_ERROR",
    );
    await expectAppError(
      createCompensationRule(db, adminCtx, fixed.id, {
        name: "Rule",
        formula: "base_amount * 0.1",
        effectiveFrom: "2020-01-01",
      }),
      "VALIDATION_ERROR",
    );
  });

  it("previews a formula from the salary on that date, without saving anything", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());
    await recordSalary(db, adminCtx, employee.id, {
      salaryType: "MONTHLY",
      baseAmount: "900",
      currency: "USD",
      effectiveFrom: "2020-01-01",
    });
    const formula = await createCompensationComponent(db, adminCtx, {
      name: "Retention",
      code: `RET${uniqueSuffix().slice(0, 4).toUpperCase()}`,
      componentType: "ALLOWANCE",
      calculationMethod: "FORMULA",
      defaultValue: "0",
      currency: "USD",
    });
    await createCompensationRule(db, adminCtx, formula.id, {
      name: "Ten percent",
      formula: "base_amount * 0.1",
      roundingMode: "HALF_UP",
      roundingScale: 2,
      effectiveFrom: "2020-01-01",
    });
    await assignCompensationComponent(db, adminCtx, employee.id, {
      componentId: formula.id,
      assignedValue: "0",
      effectiveFrom: "2020-01-01",
    });

    const preview = await previewCompensation(db, adminCtx, employee.id, {
      componentId: formula.id,
      date: "2020-06-15",
    });
    expect(preview.amount).toBe("90.00");
    expect(await db.compensationRule.count({ where: { componentId: formula.id } })).toBe(1);
  });
});

describe("Tenant isolation, RBAC and events", () => {
  it("another organization cannot see or assign compensation for an employee", async () => {
    const first = await setupOrg();
    const second = await setupOrg();
    const employee = await createEmployee(db, first.adminCtx, employeeInput());
    await recordSalary(db, first.adminCtx, employee.id, {
      salaryType: "MONTHLY",
      baseAmount: "900",
      currency: "USD",
      effectiveFrom: "2020-01-01",
    });

    const seen = await getEmployeeCompensation(db, second.adminCtx, employee.id);
    expect(seen.current).toBeNull();
    expect(seen.history).toHaveLength(0);
    await expectAppError(
      recordSalary(db, second.adminCtx, employee.id, {
        salaryType: "MONTHLY",
        baseAmount: "1",
        currency: "USD",
        effectiveFrom: "2021-01-01",
      }),
      "NOT_FOUND",
    );
  });

  it("staff without compensation permissions cannot read or change salaries", async () => {
    const { adminCtx, staffCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());
    await expectAppError(getEmployeeCompensation(db, staffCtx, employee.id), "FORBIDDEN");
    await expectAppError(
      recordSalary(db, staffCtx, employee.id, {
        salaryType: "MONTHLY",
        baseAmount: "900",
        currency: "USD",
        effectiveFrom: "2020-01-01",
      }),
      "FORBIDDEN",
    );
  });

  it("events and audit entries record that a salary changed, never the amount", async () => {
    const { organizationId, adminCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());
    await recordSalary(db, adminCtx, employee.id, {
      salaryType: "MONTHLY",
      baseAmount: "1234.56",
      currency: "USD",
      effectiveFrom: "2020-01-01",
    });

    const events = await db.employeeEvent.findMany({
      where: { employeeId: employee.id, type: "COMPENSATION_CHANGED" },
    });
    const audit = await db.auditLog.findMany({
      where: { organizationId, action: { startsWith: "compensation." } },
    });
    expect(events).toHaveLength(1);
    expect(audit.length).toBeGreaterThan(0);
    const serialized = JSON.stringify([events, audit]);
    expect(serialized).not.toContain("1234.56");
    expect(serialized).not.toContain("1234");
  });
});
