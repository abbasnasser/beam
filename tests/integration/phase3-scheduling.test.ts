/**
 * Phase 3 scheduling (service layer, real PostgreSQL): templates, monthly
 * schedules, constraint-checked edits, approval and publishing, versioning,
 * solver proposals (fake solver here), employee access and tenant isolation.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db/create-client";
import { AppError } from "@/lib/errors/app-error";
import { createDepartment } from "@/modules/departments/service";
import {
  addAssignment,
  approveSchedule,
  createLeaveRequest,
  createRevision,
  createSchedule,
  createShiftTemplate,
  createStaffingRequirement,
  decideLeaveRequest,
  generateProposal,
  getSchedule,
  listMySchedule,
  publishSchedule,
  removeAssignment,
  setAssignmentLock,
  setEmployeeAvailability,
  submitSchedule,
} from "@/modules/scheduling/service";
import { createEmployee, linkEmployeeAccount } from "@/modules/workforce/service";
import { resolveTenantContext, type TenantContext } from "@/lib/tenancy";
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
  process.env.SCHEDULER_TOKEN ??= "test-scheduler-token-0123456789";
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
  const staffUser = await createUser(db, { name: `Staff ${suffix}`, email: `staff-${suffix}@example.test` });
  await addMember(db, provisioned.organizationId, staffUser.id, "STAFF");
  const staffCtx = await resolveTenantContext(db, await principal(db, staffUser.id), provisioned.slug);
  const second = await createUser(db, {
    name: `Approver ${suffix}`,
    email: `approver-${suffix}@example.test`,
  });
  await addMember(db, provisioned.organizationId, second.id, "ORG_ADMIN");
  const approverCtx = await resolveTenantContext(db, await principal(db, second.id), provisioned.slug);
  return {
    organizationId: provisioned.organizationId,
    slug: provisioned.slug,
    adminCtx,
    staffCtx,
    approverCtx,
    suffix,
  };
}

async function departmentWithStaff(ctx: TenantContext, count = 3) {
  const department = await createDepartment(db, ctx, {
    name: `Ward ${uniqueSuffix()}`,
    code: `W${uniqueSuffix().slice(0, 4).toUpperCase()}`,
  });
  const employees = [];
  for (let i = 0; i < count; i++) {
    employees.push(
      await createEmployee(db, ctx, {
        firstName: `Nurse${i}`,
        lastName: "Test",
        dateOfBirth: "1990-05-01",
        phone: "+961 70 123456",
        email: `nurse-${uniqueSuffix()}@example.test`,
        hireDate: "2020-01-01",
        employmentType: "FULL_TIME",
        primaryDepartmentId: department.id,
      }),
    );
  }
  return { department, employees };
}

async function template(ctx: TenantContext, overrides: Record<string, unknown> = {}) {
  return createShiftTemplate(db, ctx, {
    name: "Day shift",
    code: `D${uniqueSuffix().slice(0, 5).toUpperCase()}`,
    startTime: "08:00",
    endTime: "16:00",
    breakMinutes: 30,
    shiftType: "DAY",
    ...overrides,
  });
}

describe("Shift templates", () => {
  it("an overnight template crosses midnight and computes paid time", async () => {
    const { adminCtx } = await setupOrg();
    const night = await template(adminCtx, {
      name: "Night",
      startTime: "22:00",
      endTime: "06:00",
      breakMinutes: 30,
      paidBreakMinutes: 15,
      shiftType: "OVERNIGHT",
    });
    expect(night.startTime).toBe("22:00");
    expect(night.endTime).toBe("06:00");
    // Work through the schedule path so the timing is computed, not hard-coded.
    const { department, employees } = await departmentWithStaff(adminCtx, 1);
    const schedule = await createSchedule(db, adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });
    const added = await addAssignment(db, adminCtx, schedule.id, {
      employeeId: employees[0]!.id,
      shiftTemplateId: night.id,
      workDate: "2026-12-01",
    });
    expect(added.startsAt.toISOString()).toBe("2026-12-01T22:00:00.000Z");
    expect(added.endsAt.toISOString()).toBe("2026-12-02T06:00:00.000Z");
    expect(added.paidMinutes).toBe(8 * 60 - 30 + 15);
  });

  it("rejects malformed times and duplicate codes", async () => {
    const { adminCtx } = await setupOrg();
    await expectAppError(template(adminCtx, { startTime: "25:00" }), "VALIDATION_ERROR");
    const first = await template(adminCtx, { code: "SAMEONE" });
    expect(first.code).toBe("SAMEONE");
    await expectAppError(template(adminCtx, { code: "SAMEONE" }), "CONFLICT");
  });
});

describe("Monthly schedules and constraint-checked edits", () => {
  it("one schedule per department and month, and no duplicate shifts on one day", async () => {
    const { adminCtx } = await setupOrg();
    const { department, employees } = await departmentWithStaff(adminCtx, 1);
    const day = await template(adminCtx);
    const schedule = await createSchedule(db, adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });
    await expectAppError(
      createSchedule(db, adminCtx, { departmentId: department.id, year: 2026, month: 12 }),
      "CONFLICT",
    );
    await addAssignment(db, adminCtx, schedule.id, {
      employeeId: employees[0]!.id,
      shiftTemplateId: day.id,
      workDate: "2026-12-02",
    });
    await expectAppError(
      addAssignment(db, adminCtx, schedule.id, {
        employeeId: employees[0]!.id,
        shiftTemplateId: day.id,
        workDate: "2026-12-02",
      }),
      "CONFLICT",
    );
  });

  it("rejects a shift with too little rest after a night shift", async () => {
    const { adminCtx } = await setupOrg();
    const { department, employees } = await departmentWithStaff(adminCtx, 1);
    const night = await template(adminCtx, {
      code: "NGT",
      startTime: "22:00",
      endTime: "06:00",
      shiftType: "NIGHT",
    });
    const day = await template(adminCtx, { code: "DAY2" });
    const schedule = await createSchedule(db, adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });
    await addAssignment(db, adminCtx, schedule.id, {
      employeeId: employees[0]!.id,
      shiftTemplateId: night.id,
      workDate: "2026-12-01",
    });
    // Night ends 06:00 on 2 Dec; a 08:00 start is 2h later, below the default 11h rest.
    await expectAppError(
      addAssignment(db, adminCtx, schedule.id, {
        employeeId: employees[0]!.id,
        shiftTemplateId: day.id,
        workDate: "2026-12-02",
      }),
      "CONFLICT",
    );
  });

  it("blocks unavailable days and approved leave, but not pending leave", async () => {
    const { adminCtx } = await setupOrg();
    const { department, employees } = await departmentWithStaff(adminCtx, 1);
    const day = await template(adminCtx);
    const emp = employees[0]!;
    await setEmployeeAvailability(db, adminCtx, emp.id, {
      maxMonthlyHours: null,
      contractualMonthlyHours: null,
      minRestHours: 11,
      maxConsecutiveDays: 6,
      preferredWeekdays: [],
      unavailableDates: ["2026-12-03"],
      preferredShiftTypes: [],
    });
    const leave = await createLeaveRequest(db, adminCtx, emp.id, {
      startDate: "2026-12-05",
      endDate: "2026-12-05",
    });
    const schedule = await createSchedule(db, adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });

    // Pending leave does not block.
    await expect(
      addAssignment(db, adminCtx, schedule.id, {
        employeeId: emp.id,
        shiftTemplateId: day.id,
        workDate: "2026-12-05",
      }),
    ).resolves.toBeDefined();
    await removeAssignment(db, adminCtx, (await getSchedule(db, adminCtx, schedule.id)).assignments[0]!.id);

    await decideLeaveRequest(db, adminCtx, leave.id, "APPROVED");
    await expectAppError(
      addAssignment(db, adminCtx, schedule.id, {
        employeeId: emp.id,
        shiftTemplateId: day.id,
        workDate: "2026-12-05",
      }),
      "CONFLICT",
    );
    await expectAppError(
      addAssignment(db, adminCtx, schedule.id, {
        employeeId: emp.id,
        shiftTemplateId: day.id,
        workDate: "2026-12-03",
      }),
      "CONFLICT",
    );
  });

  it("refuses an employee who does not belong to the department", async () => {
    const { adminCtx } = await setupOrg();
    const { department } = await departmentWithStaff(adminCtx, 0);
    const outsider = await createEmployee(db, adminCtx, {
      firstName: "Out",
      lastName: "Side",
      dateOfBirth: "1990-05-01",
      phone: "+961 70 123456",
      email: `out-${uniqueSuffix()}@example.test`,
      hireDate: "2020-01-01",
      employmentType: "FULL_TIME",
    });
    const day = await template(adminCtx);
    const schedule = await createSchedule(db, adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });
    await expectAppError(
      addAssignment(db, adminCtx, schedule.id, {
        employeeId: outsider.id,
        shiftTemplateId: day.id,
        workDate: "2026-12-02",
      }),
      "VALIDATION_ERROR",
    );
  });

  it("staff without edit permission cannot change a schedule", async () => {
    const { adminCtx, staffCtx } = await setupOrg();
    const { department, employees } = await departmentWithStaff(adminCtx, 1);
    const day = await template(adminCtx);
    const schedule = await createSchedule(db, adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });
    await expectAppError(
      addAssignment(db, staffCtx, schedule.id, {
        employeeId: employees[0]!.id,
        shiftTemplateId: day.id,
        workDate: "2026-12-02",
      }),
      "FORBIDDEN",
    );
  });

  it("locked assignments cannot be removed until unlocked", async () => {
    const { adminCtx } = await setupOrg();
    const { department, employees } = await departmentWithStaff(adminCtx, 1);
    const day = await template(adminCtx);
    const schedule = await createSchedule(db, adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });
    const shift = await addAssignment(db, adminCtx, schedule.id, {
      employeeId: employees[0]!.id,
      shiftTemplateId: day.id,
      workDate: "2026-12-02",
    });
    await setAssignmentLock(db, adminCtx, shift.id, true);
    await expectAppError(removeAssignment(db, adminCtx, shift.id), "CONFLICT");
    await setAssignmentLock(db, adminCtx, shift.id, false);
    await removeAssignment(db, adminCtx, shift.id);
  });
});

describe("Approval, publishing and versions", () => {
  async function readySchedule() {
    const setup = await setupOrg();
    const { department, employees } = await departmentWithStaff(setup.adminCtx, 2);
    const day = await template(setup.adminCtx);
    const schedule = await createSchedule(db, setup.adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });
    await addAssignment(db, setup.adminCtx, schedule.id, {
      employeeId: employees[0]!.id,
      shiftTemplateId: day.id,
      workDate: "2026-12-02",
    });
    return { ...setup, department, employees, day, schedule };
  }

  it("the person who submitted cannot approve (separation of duties)", async () => {
    const { adminCtx, schedule } = await readySchedule();
    await submitSchedule(db, adminCtx, schedule.id, {});
    await expectAppError(approveSchedule(db, adminCtx, schedule.id, {}), "FORBIDDEN");
  });

  it("a different authorized approver approves, then publishing makes it visible", async () => {
    const { adminCtx, approverCtx, schedule } = await readySchedule();
    await submitSchedule(db, adminCtx, schedule.id, {});
    await approveSchedule(db, approverCtx, schedule.id, {});
    const published = await publishSchedule(db, approverCtx, schedule.id);
    expect(published.status).toBe("PUBLISHED");
    expect(published.publishedAt).not.toBeNull();
  });

  it("publishing archives the previous version and keeps its history", async () => {
    const { adminCtx, approverCtx, schedule } = await readySchedule();
    await submitSchedule(db, adminCtx, schedule.id, {});
    await approveSchedule(db, approverCtx, schedule.id, {});
    await publishSchedule(db, approverCtx, schedule.id);

    const revision = await createRevision(db, adminCtx, schedule.id, { comment: "Swap" });
    expect(revision.version).toBe(2);
    expect(revision.status).toBe("DRAFT");
    const copied = await db.shiftAssignment.count({ where: { scheduleId: revision.id } });
    expect(copied).toBe(1);

    // The published version cannot be edited directly.
    await expectAppError(
      addAssignment(db, adminCtx, schedule.id, {
        employeeId: (await db.shiftAssignment.findFirstOrThrow({ where: { scheduleId: schedule.id } }))
          .employeeId,
        shiftTemplateId: (await db.shiftAssignment.findFirstOrThrow({ where: { scheduleId: schedule.id } }))
          .shiftTemplateId,
        workDate: "2026-12-10",
      }),
      "CONFLICT",
    );

    await submitSchedule(db, adminCtx, revision.id, {});
    await approveSchedule(db, approverCtx, revision.id, {});
    await publishSchedule(db, approverCtx, revision.id);
    expect((await db.schedule.findUniqueOrThrow({ where: { id: schedule.id } })).status).toBe("ARCHIVED");
    expect(await db.scheduleApproval.count({ where: { scheduleId: schedule.id } })).toBeGreaterThan(0);
  });
});

describe("Solver proposals", () => {
  /** A fake solver that assigns the first employee to each required day. */
  function fakeSolver(
    assignments: (problem: {
      employees: { id: string }[];
      requirements: { date: string; templateId: string }[];
    }) => unknown[],
    status = "FEASIBLE",
  ) {
    return (async (_url: string, init: RequestInit) => {
      const problem = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          status,
          durationMs: 5,
          objective: 0,
          assignments: assignments(problem),
          shortages: [],
          unassignedEmployeeIds: [],
          stats: {},
          message: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;
  }

  it("saves a proposal as a draft, marks it generated, and never approves it", async () => {
    const { adminCtx, department, employees, day, schedule } = await (async () => {
      const setup = await setupOrg();
      const deptStaff = await departmentWithStaff(setup.adminCtx, 2);
      const dayT = await template(setup.adminCtx);
      await createStaffingRequirement(db, setup.adminCtx, deptStaff.department.id, {
        shiftTemplateId: dayT.id,
        minHeadcount: 1,
      });
      const sched = await createSchedule(db, setup.adminCtx, {
        departmentId: deptStaff.department.id,
        year: 2026,
        month: 12,
      });
      return {
        ...setup,
        department: deptStaff.department,
        employees: deptStaff.employees,
        day: dayT,
        schedule: sched,
        adminCtx: setup.adminCtx,
      };
    })();

    const outcome = await generateProposal(
      db,
      adminCtx,
      schedule.id,
      {},
      {
        solver: fakeSolver((problem) => [
          { employeeId: problem.employees[0]!.id, date: "2026-12-02", templateId: day.id },
        ]),
      },
    );
    expect(outcome.infeasible).toBe(false);
    const after = await db.schedule.findUniqueOrThrow({ where: { id: schedule.id } });
    expect(after.status).toBe("DRAFT");
    const rows = await db.shiftAssignment.findMany({ where: { scheduleId: schedule.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.source).toBe("GENERATED");
    expect(department.id).toBeDefined();
    expect(employees.length).toBeGreaterThan(0);
  });

  it("keeps locked assignments when a proposal replaces the rest", async () => {
    const setup = await setupOrg();
    const { department, employees } = await departmentWithStaff(setup.adminCtx, 2);
    const dayT = await template(setup.adminCtx);
    const schedule = await createSchedule(db, setup.adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });
    const locked = await addAssignment(db, setup.adminCtx, schedule.id, {
      employeeId: employees[1]!.id,
      shiftTemplateId: dayT.id,
      workDate: "2026-12-04",
    });
    await setAssignmentLock(db, setup.adminCtx, locked.id, true);

    await generateProposal(
      db,
      setup.adminCtx,
      schedule.id,
      {},
      {
        solver: fakeSolver(() => [
          { employeeId: employees[1]!.id, date: "2026-12-04", templateId: dayT.id },
          { employeeId: employees[0]!.id, date: "2026-12-06", templateId: dayT.id },
        ]),
      },
    );
    const rows = await db.shiftAssignment.findMany({ where: { scheduleId: schedule.id } });
    expect(rows.find((r) => r.id === locked.id)).toBeDefined();
    expect(
      rows.some(
        (r) => r.employeeId === employees[0]!.id && r.workDate.toISOString().slice(0, 10) === "2026-12-06",
      ),
    ).toBe(true);
  });

  it("records an infeasible result and changes nothing", async () => {
    const setup = await setupOrg();
    const { department, employees } = await departmentWithStaff(setup.adminCtx, 1);
    const dayT = await template(setup.adminCtx);
    const schedule = await createSchedule(db, setup.adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });
    await addAssignment(db, setup.adminCtx, schedule.id, {
      employeeId: employees[0]!.id,
      shiftTemplateId: dayT.id,
      workDate: "2026-12-02",
    });

    const outcome = await generateProposal(
      db,
      setup.adminCtx,
      schedule.id,
      {},
      {
        solver: fakeSolver(() => [], "INFEASIBLE"),
      },
    );
    expect(outcome.infeasible).toBe(true);
    const job = await db.scheduleGenerationJob.findFirstOrThrow({ where: { scheduleId: schedule.id } });
    expect(job.status).toBe("INFEASIBLE");
    expect(await db.shiftAssignment.count({ where: { scheduleId: schedule.id } })).toBe(1);
  });

  it("a proposal that breaks a hard rule is rejected, not saved", async () => {
    const setup = await setupOrg();
    const { department, employees } = await departmentWithStaff(setup.adminCtx, 1);
    const dayT = await template(setup.adminCtx);
    const schedule = await createSchedule(db, setup.adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });
    const outcome = await generateProposal(
      db,
      setup.adminCtx,
      schedule.id,
      {},
      {
        solver: fakeSolver(() => [
          { employeeId: employees[0]!.id, date: "2026-12-02", templateId: dayT.id },
          { employeeId: employees[0]!.id, date: "2026-12-02", templateId: dayT.id },
        ]),
      },
    );
    expect(outcome.proposal).toBeNull();
    expect(outcome.violations.length).toBeGreaterThan(0);
    expect(await db.shiftAssignment.count({ where: { scheduleId: schedule.id } })).toBe(0);
  });
});

describe("Employee access and tenant isolation", () => {
  it("an employee sees only their own published shifts", async () => {
    const setup = await setupOrg();
    const { department, employees } = await departmentWithStaff(setup.adminCtx, 2);
    const dayT = await template(setup.adminCtx);
    const schedule = await createSchedule(db, setup.adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });
    await addAssignment(db, setup.adminCtx, schedule.id, {
      employeeId: employees[0]!.id,
      shiftTemplateId: dayT.id,
      workDate: "2026-12-02",
    });
    await addAssignment(db, setup.adminCtx, schedule.id, {
      employeeId: employees[1]!.id,
      shiftTemplateId: dayT.id,
      workDate: "2026-12-03",
    });

    // Link the first employee to the staff member.
    await linkEmployeeAccount(db, setup.adminCtx, employees[0]!.id, { userId: setup.staffCtx.userId });

    expect((await listMySchedule(db, setup.staffCtx, 2026, 12)).shifts).toHaveLength(0);
    await submitSchedule(db, setup.adminCtx, schedule.id, {});
    await approveSchedule(db, setup.approverCtx, schedule.id, {});
    await publishSchedule(db, setup.approverCtx, schedule.id);

    const mine = await listMySchedule(db, setup.staffCtx, 2026, 12);
    expect(mine.shifts).toHaveLength(1);
    expect(mine.shifts[0]!.workDate).toBe("2026-12-02");
    expect(mine.totalPaidMinutes).toBeGreaterThan(0);
  });

  it("another organization cannot read or change a schedule", async () => {
    const first = await setupOrg();
    const second = await setupOrg();
    const { department } = await departmentWithStaff(first.adminCtx, 1);
    const schedule = await createSchedule(db, first.adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });
    await expectAppError(getSchedule(db, second.adminCtx, schedule.id), "NOT_FOUND");
    await expectAppError(publishSchedule(db, second.approverCtx, schedule.id), "NOT_FOUND");
  });

  it("staffing requirements are reported as shortages", async () => {
    const setup = await setupOrg();
    const { department, employees } = await departmentWithStaff(setup.adminCtx, 1);
    const dayT = await template(setup.adminCtx);
    await createStaffingRequirement(db, setup.adminCtx, department.id, {
      shiftTemplateId: dayT.id,
      minHeadcount: 2,
    });
    const schedule = await createSchedule(db, setup.adminCtx, {
      departmentId: department.id,
      year: 2026,
      month: 12,
    });
    await addAssignment(db, setup.adminCtx, schedule.id, {
      employeeId: employees[0]!.id,
      shiftTemplateId: dayT.id,
      workDate: "2026-12-02",
    });
    const view = await getSchedule(db, setup.adminCtx, schedule.id);
    const row = view.coverage.find((c) => c.workDate === "2026-12-02");
    expect(row).toMatchObject({ minHeadcount: 2, assigned: 1, shortage: 1 });
  });
});
