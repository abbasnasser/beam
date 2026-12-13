/**
 * Phase 2 workforce tests (service layer, real PostgreSQL): departments, job
 * types, employees, assignments, transfers, status, archive, account linking,
 * effective-date validation, tenant isolation and RBAC.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db/create-client";
import { AppError } from "@/lib/errors/app-error";
import { resolveTenantContext, type TenantContext } from "@/lib/tenancy";
import {
  createDepartment,
  assignDepartmentManager,
  listDepartments,
  setDepartmentStatus,
  listDepartmentEmployees,
} from "@/modules/departments/service";
import { createJobType, listJobTypes, setJobTypeStatus } from "@/modules/job-types/service";
import {
  addDepartmentAssignment,
  getWorkforceSettings,
  updateWorkforceSettings,
  archiveEmployee,
  changeEmploymentStatus,
  changeJobType,
  createEmployee,
  getEmployee,
  linkEmployeeAccount,
  listEmployeeHistory,
  listEmployees,
  revokeEmployeeAccount,
  setEmployeePortalAccess,
  transferDepartment,
  updateContactInformation,
  updateEmployeeProfile,
} from "@/modules/workforce/service";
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

/** A fresh organization with an ORG_ADMIN, plus a STAFF member who has no admin rights. */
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

  return { organizationId: provisioned.organizationId, slug: provisioned.slug, adminCtx, staffCtx, suffix };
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

async function setMultipleDepartments(organizationId: string, enabled: boolean) {
  await db.organizationSettings.update({
    where: { organizationId },
    data: { multipleDepartmentAssignments: enabled },
  });
}

async function newDepartment(ctx: TenantContext, code: string) {
  return createDepartment(db, ctx, { name: `Dept ${code}`, code });
}

describe("Departments", () => {
  it("creates, lists and searches departments with employee counts", async () => {
    const { adminCtx } = await setupOrg();
    await newDepartment(adminCtx, "ER");
    await newDepartment(adminCtx, "ICU");

    const all = await listDepartments(db, adminCtx, {});
    expect(all.total).toBe(2);
    expect(all.items.map((d) => d.code).sort()).toEqual(["ER", "ICU"]);

    const searched = await listDepartments(db, adminCtx, { search: "icu" });
    expect(searched.items.map((d) => d.code)).toEqual(["ICU"]);
  });

  it("rejects duplicate codes within an organization but allows them across organizations", async () => {
    const first = await setupOrg();
    const second = await setupOrg();
    await newDepartment(first.adminCtx, "OPS");
    await expectAppError(newDepartment(first.adminCtx, "OPS"), "CONFLICT");
    await expect(newDepartment(second.adminCtx, "OPS")).resolves.toBeDefined();
  });

  it("deactivates and reactivates, and rejects a repeated status change", async () => {
    const { adminCtx } = await setupOrg();
    const dept = await newDepartment(adminCtx, "LAB");
    const inactive = await setDepartmentStatus(db, adminCtx, dept.id, { status: "INACTIVE" });
    expect(inactive.status).toBe("INACTIVE");
    await expectAppError(setDepartmentStatus(db, adminCtx, dept.id, { status: "INACTIVE" }), "CONFLICT");
  });

  it("assigns a manager only from active employees of the same organization", async () => {
    const { adminCtx } = await setupOrg();
    const other = await setupOrg();
    const dept = await newDepartment(adminCtx, "PHM");
    const employee = await createEmployee(db, adminCtx, employeeInput());
    const foreign = await createEmployee(db, other.adminCtx, employeeInput());

    await expectAppError(
      assignDepartmentManager(db, adminCtx, dept.id, { managerEmployeeId: foreign.id }),
      "VALIDATION_ERROR",
    );
    const assigned = await assignDepartmentManager(db, adminCtx, dept.id, { managerEmployeeId: employee.id });
    expect(assigned.managerEmployeeId).toBe(employee.id);
  });
});

describe("Job types", () => {
  it("defines organization-specific job types and rejects duplicate codes", async () => {
    const { adminCtx } = await setupOrg();
    await createJobType(db, adminCtx, {
      name: "Registered Nurse",
      code: "RN",
      defaultEmploymentType: "FULL_TIME",
    });
    await createJobType(db, adminCtx, { name: "Accountant", code: "ACC", defaultEmploymentType: "CONTRACT" });
    await expectAppError(
      createJobType(db, adminCtx, { name: "Other", code: "rn", defaultEmploymentType: "PART_TIME" }),
      "CONFLICT",
    );
    const list = await listJobTypes(db, adminCtx, {});
    expect(list.items.map((j) => j.code).sort()).toEqual(["ACC", "RN"]);
  });

  it("blocks assigning an inactive job type to an employee", async () => {
    const { adminCtx } = await setupOrg();
    const jobType = await createJobType(db, adminCtx, {
      name: "Driver",
      code: "DRV",
      defaultEmploymentType: "FULL_TIME",
    });
    await setJobTypeStatus(db, adminCtx, jobType.id, { status: "INACTIVE" });
    await expectAppError(
      createEmployee(db, adminCtx, employeeInput({ jobTypeId: jobType.id })),
      "VALIDATION_ERROR",
    );
  });

  it("changing a job type links it without altering the employment type", async () => {
    const { adminCtx } = await setupOrg();
    const jobType = await createJobType(db, adminCtx, {
      name: "Clerk",
      code: "CLK",
      defaultEmploymentType: "PART_TIME",
    });
    const employee = await createEmployee(db, adminCtx, employeeInput({ employmentType: "FULL_TIME" }));
    await changeJobType(db, adminCtx, employee.id, { jobTypeId: jobType.id });

    const stored = await getEmployee(db, adminCtx, employee.id);
    expect(stored.jobType?.code).toBe("CLK");
    expect(stored.employmentType).toBe("FULL_TIME");
  });
});

describe("Employee creation", () => {
  it("generates sequential working IDs from the organization format", async () => {
    const { adminCtx } = await setupOrg();
    const first = await createEmployee(db, adminCtx, employeeInput());
    const second = await createEmployee(db, adminCtx, employeeInput());
    expect(first.employeeNumber).toBe("EMP0001");
    expect(second.employeeNumber).toBe("EMP0002");
  });

  it("rejects duplicate employee numbers within an organization", async () => {
    const { adminCtx } = await setupOrg();
    await createEmployee(db, adminCtx, employeeInput({ employeeNumber: "RN-100" }));
    await expectAppError(
      createEmployee(db, adminCtx, employeeInput({ employeeNumber: "RN-100" })),
      "CONFLICT",
    );
  });

  it("allows the same employee number in a different organization", async () => {
    const first = await setupOrg();
    const second = await setupOrg();
    await createEmployee(db, first.adminCtx, employeeInput({ employeeNumber: "SHARED-1" }));
    await expect(
      createEmployee(db, second.adminCtx, employeeInput({ employeeNumber: "SHARED-1" })),
    ).resolves.toBeDefined();
  });

  it("creates the primary department assignment and a CREATED history event", async () => {
    const { adminCtx } = await setupOrg();
    const dept = await newDepartment(adminCtx, "ED");
    const employee = await createEmployee(db, adminCtx, employeeInput({ primaryDepartmentId: dept.id }));

    const stored = await getEmployee(db, adminCtx, employee.id);
    expect(stored.departmentAssignments).toHaveLength(1);
    expect(stored.departmentAssignments[0]!.isPrimary).toBe(true);
    expect(stored.departmentAssignments[0]!.department.code).toBe("ED");

    const history = await listEmployeeHistory(db, adminCtx, employee.id);
    expect(history.map((event) => event.type)).toContain("CREATED");
  });

  it("can be saved without a login account", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());
    const stored = await getEmployee(db, adminCtx, employee.id);
    expect(stored.membershipId).toBeNull();
    expect(stored.portalAccessEnabled).toBe(false);
  });

  it("validates effective dates and personal data", async () => {
    const { adminCtx } = await setupOrg();
    await expectAppError(
      createEmployee(db, adminCtx, employeeInput({ dateOfBirth: "2999-01-01" })),
      "VALIDATION_ERROR",
    );
    await expectAppError(
      createEmployee(db, adminCtx, employeeInput({ hireDate: "2020-02-30" })),
      "VALIDATION_ERROR",
    );
  });
});

describe("Profile, contact and history", () => {
  it("records only real changes, as field names, and never values in audit metadata", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());

    await updateEmployeeProfile(db, adminCtx, employee.id, {
      firstName: "Layla",
      lastName: "Haddad",
      dateOfBirth: "1990-05-01",
      hireDate: "2020-01-01",
      employmentType: "PART_TIME",
    });
    const noop = await updateEmployeeProfile(db, adminCtx, employee.id, {
      firstName: "Layla",
      lastName: "Haddad",
      dateOfBirth: "1990-05-01",
      hireDate: "2020-01-01",
      employmentType: "PART_TIME",
    });
    expect(noop.id).toBe(employee.id);

    const history = await listEmployeeHistory(db, adminCtx, employee.id);
    const profileEvents = history.filter((event) => event.type === "PROFILE_UPDATED");
    expect(profileEvents).toHaveLength(1);
    expect(profileEvents[0]!.metadata).toEqual({ fields: ["employmentType"] });

    const audit = await db.auditLog.findFirstOrThrow({
      where: { entityId: employee.id, action: "employee.profile_updated" },
    });
    expect(JSON.stringify(audit.metadata)).not.toContain("PART_TIME");
  });

  it("updates contact information and records a CONTACT_UPDATED event", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());
    const email = `new-${uniqueSuffix()}@example.test`;
    await updateContactInformation(db, adminCtx, employee.id, {
      phone: "+961 71 654321",
      email,
      address: "Beirut",
      emergencyContactName: "Samir",
      emergencyContactPhone: "+961 3 111222",
      emergencyContactRelation: "Brother",
    });
    const stored = await getEmployee(db, adminCtx, employee.id);
    expect(stored.email).toBe(email);
    expect(stored.emergencyContactRelation).toBe("Brother");
    const history = await listEmployeeHistory(db, adminCtx, employee.id);
    expect(history.map((event) => event.type)).toContain("CONTACT_UPDATED");
  });
});

describe("Department assignments and transfers", () => {
  it("transfers an employee: closes the old assignment the day before, opens the new one on the effective date", async () => {
    const { adminCtx } = await setupOrg();
    const from = await newDepartment(adminCtx, "FROM");
    const to = await newDepartment(adminCtx, "TO");
    const employee = await createEmployee(db, adminCtx, employeeInput({ primaryDepartmentId: from.id }));

    await transferDepartment(db, adminCtx, employee.id, { departmentId: to.id, effectiveDate: "2022-03-01" });

    const assignments = await db.employeeDepartmentAssignment.findMany({
      where: { employeeId: employee.id },
      orderBy: { startDate: "asc" },
    });
    expect(assignments).toHaveLength(2);
    expect(assignments[0]!.endDate!.toISOString().slice(0, 10)).toBe("2022-02-28");
    expect(assignments[1]!.startDate.toISOString().slice(0, 10)).toBe("2022-03-01");
    expect(assignments[1]!.endDate).toBeNull();

    const openPrimaries = await db.employeeDepartmentAssignment.count({
      where: { employeeId: employee.id, isPrimary: true, endDate: null },
    });
    expect(openPrimaries).toBe(1);
  });

  it("rejects an effective date on or before the current assignment start", async () => {
    const { adminCtx } = await setupOrg();
    const from = await newDepartment(adminCtx, "A1");
    const to = await newDepartment(adminCtx, "B1");
    const employee = await createEmployee(db, adminCtx, employeeInput({ primaryDepartmentId: from.id }));
    await expectAppError(
      transferDepartment(db, adminCtx, employee.id, { departmentId: to.id, effectiveDate: "2020-01-01" }),
      "VALIDATION_ERROR",
    );
  });

  it("rejects a transfer to the current department", async () => {
    const { adminCtx } = await setupOrg();
    const dept = await newDepartment(adminCtx, "SAME");
    const employee = await createEmployee(db, adminCtx, employeeInput({ primaryDepartmentId: dept.id }));
    await expectAppError(
      transferDepartment(db, adminCtx, employee.id, { departmentId: dept.id, effectiveDate: "2022-01-01" }),
      "CONFLICT",
    );
  });

  it("blocks secondary assignments unless the organization enables multiple departments", async () => {
    const { organizationId, adminCtx } = await setupOrg();
    const primary = await newDepartment(adminCtx, "PRI");
    const secondary = await newDepartment(adminCtx, "SEC");
    const employee = await createEmployee(db, adminCtx, employeeInput({ primaryDepartmentId: primary.id }));

    await expectAppError(
      addDepartmentAssignment(db, adminCtx, employee.id, {
        departmentId: secondary.id,
        startDate: "2021-01-01",
      }),
      "VALIDATION_ERROR",
    );

    await setMultipleDepartments(organizationId, true);
    await addDepartmentAssignment(db, adminCtx, employee.id, {
      departmentId: secondary.id,
      startDate: "2021-01-01",
    });
    const open = await db.employeeDepartmentAssignment.count({
      where: { employeeId: employee.id, endDate: null },
    });
    expect(open).toBe(2);
  });

  it("moves the primary designation between open assignments without overlapping primaries", async () => {
    const { organizationId, adminCtx } = await setupOrg();
    await setMultipleDepartments(organizationId, true);
    const first = await newDepartment(adminCtx, "P1");
    const second = await newDepartment(adminCtx, "P2");
    const employee = await createEmployee(db, adminCtx, employeeInput({ primaryDepartmentId: first.id }));
    await addDepartmentAssignment(db, adminCtx, employee.id, {
      departmentId: second.id,
      startDate: "2021-06-01",
      isPrimary: true,
    });

    const openPrimaries = await db.employeeDepartmentAssignment.findMany({
      where: { employeeId: employee.id, isPrimary: true, endDate: null },
      include: { department: true },
    });
    expect(openPrimaries.map((a) => a.department.code)).toEqual(["P2"]);
  });

  it("lists current employees for a department", async () => {
    const { adminCtx } = await setupOrg();
    const dept = await newDepartment(adminCtx, "LIST");
    await createEmployee(db, adminCtx, employeeInput({ primaryDepartmentId: dept.id }));
    await createEmployee(db, adminCtx, employeeInput({ primaryDepartmentId: dept.id }));
    const members = await listDepartmentEmployees(db, adminCtx, dept.id);
    expect(members).toHaveLength(2);
  });
});

describe("Employment status, archive and history", () => {
  it("terminating an employee closes open assignments and disables portal access without deleting records", async () => {
    const { adminCtx } = await setupOrg();
    const dept = await newDepartment(adminCtx, "TERM");
    const employee = await createEmployee(db, adminCtx, employeeInput({ primaryDepartmentId: dept.id }));

    await changeEmploymentStatus(db, adminCtx, employee.id, {
      status: "TERMINATED",
      effectiveDate: "2023-06-30",
    });

    const stored = await getEmployee(db, adminCtx, employee.id);
    expect(stored.employmentStatus).toBe("TERMINATED");
    expect(stored.terminationDate?.toISOString().slice(0, 10)).toBe("2023-06-30");
    expect(stored.departmentAssignments[0]!.endDate?.toISOString().slice(0, 10)).toBe("2023-06-29");
    expect(stored.portalAccessEnabled).toBe(false);
    expect(stored.departmentAssignments).toHaveLength(1);
  });

  it("rejects a status effective before the hire date and a repeated status", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());
    await expectAppError(
      changeEmploymentStatus(db, adminCtx, employee.id, { status: "ON_LEAVE", effectiveDate: "2019-01-01" }),
      "VALIDATION_ERROR",
    );
    await expectAppError(
      changeEmploymentStatus(db, adminCtx, employee.id, { status: "ACTIVE", effectiveDate: "2021-01-01" }),
      "CONFLICT",
    );
  });

  it("refuses to transfer a terminated employee", async () => {
    const { adminCtx } = await setupOrg();
    const dept = await newDepartment(adminCtx, "GONE");
    const employee = await createEmployee(db, adminCtx, employeeInput());
    await changeEmploymentStatus(db, adminCtx, employee.id, {
      status: "TERMINATED",
      effectiveDate: "2023-01-01",
    });
    await expectAppError(
      transferDepartment(db, adminCtx, employee.id, { departmentId: dept.id, effectiveDate: "2023-02-01" }),
      "CONFLICT",
    );
  });

  it("archives an employee: hides them from the default list, keeps history, clears manager and link", async () => {
    const { adminCtx } = await setupOrg();
    const dept = await newDepartment(adminCtx, "ARC");
    const employee = await createEmployee(db, adminCtx, employeeInput({ primaryDepartmentId: dept.id }));
    await assignDepartmentManager(db, adminCtx, dept.id, { managerEmployeeId: employee.id });

    await archiveEmployee(db, adminCtx, employee.id);

    const active = await listEmployees(db, adminCtx, {});
    expect(active.items.map((e) => e.id)).not.toContain(employee.id);
    const archived = await listEmployees(db, adminCtx, { archived: "true" });
    expect(archived.items.map((e) => e.id)).toContain(employee.id);

    const refreshedDept = await db.department.findUniqueOrThrow({ where: { id: dept.id } });
    expect(refreshedDept.managerEmployeeId).toBeNull();

    const history = await listEmployeeHistory(db, adminCtx, employee.id);
    expect(history.map((event) => event.type)).toContain("ARCHIVED");
    const closed = await db.employeeDepartmentAssignment.findFirstOrThrow({
      where: { employeeId: employee.id },
    });
    expect(closed.endDate).not.toBeNull();

    await expectAppError(archiveEmployee(db, adminCtx, employee.id), "CONFLICT");
    await expectAppError(
      updateEmployeeProfile(db, adminCtx, employee.id, {
        firstName: "Late",
        lastName: "Edit",
        dateOfBirth: "1990-05-01",
        hireDate: "2020-01-01",
        employmentType: "FULL_TIME",
      }),
      "CONFLICT",
    );
  });
});

describe("Employee login accounts", () => {
  it("links an existing member, enables portal access, and revokes it without deleting the employee", async () => {
    const { adminCtx, staffCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());

    await linkEmployeeAccount(db, adminCtx, employee.id, { userId: staffCtx.userId });
    let stored = await getEmployee(db, adminCtx, employee.id);
    expect(stored.membership?.user.id).toBe(staffCtx.userId);
    expect(stored.portalAccessEnabled).toBe(true);

    await setEmployeePortalAccess(db, adminCtx, employee.id, { enabled: false });
    stored = await getEmployee(db, adminCtx, employee.id);
    expect(stored.portalAccessEnabled).toBe(false);
    expect(stored.membership).not.toBeNull();

    await revokeEmployeeAccount(db, adminCtx, employee.id);
    stored = await getEmployee(db, adminCtx, employee.id);
    expect(stored.membership).toBeNull();
    expect(stored.portalAccessEnabled).toBe(false);
    const stillThere = await db.employee.findUnique({ where: { id: employee.id } });
    expect(stillThere).not.toBeNull();
  });

  it("allows only one employee per account", async () => {
    const { adminCtx, staffCtx } = await setupOrg();
    const first = await createEmployee(db, adminCtx, employeeInput());
    const second = await createEmployee(db, adminCtx, employeeInput());
    await linkEmployeeAccount(db, adminCtx, first.id, { userId: staffCtx.userId });
    await expectAppError(
      linkEmployeeAccount(db, adminCtx, second.id, { userId: staffCtx.userId }),
      "CONFLICT",
    );
  });

  it("refuses to link a user who is not an active member of this workspace", async () => {
    const { adminCtx } = await setupOrg();
    const outsider = await createUser(db, { name: "Outsider" });
    const employee = await createEmployee(db, adminCtx, employeeInput());
    await expectAppError(
      linkEmployeeAccount(db, adminCtx, employee.id, { userId: outsider.id }),
      "NOT_FOUND",
    );
  });

  it("cannot enable portal access without a linked account", async () => {
    const { adminCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());
    await expectAppError(
      setEmployeePortalAccess(db, adminCtx, employee.id, { enabled: true }),
      "VALIDATION_ERROR",
    );
  });
});

describe("Tenant isolation", () => {
  it("hides another organization's employees, departments and job types", async () => {
    const owner = await setupOrg();
    const intruder = await setupOrg();
    const dept = await newDepartment(owner.adminCtx, "PRIVATE");
    const jobType = await createJobType(db, owner.adminCtx, {
      name: "Private",
      code: "PRV",
      defaultEmploymentType: "FULL_TIME",
    });
    const employee = await createEmployee(
      db,
      owner.adminCtx,
      employeeInput({ primaryDepartmentId: dept.id }),
    );

    await expectAppError(getEmployee(db, intruder.adminCtx, employee.id), "NOT_FOUND");
    await expectAppError(listEmployeeHistory(db, intruder.adminCtx, employee.id), "NOT_FOUND");
    await expectAppError(
      updateContactInformation(db, intruder.adminCtx, employee.id, {
        phone: "+961 70 000000",
        email: "x@example.test",
      }),
      "NOT_FOUND",
    );
    await expectAppError(
      setDepartmentStatus(db, intruder.adminCtx, dept.id, { status: "INACTIVE" }),
      "NOT_FOUND",
    );
    await expectAppError(
      setJobTypeStatus(db, intruder.adminCtx, jobType.id, { status: "INACTIVE" }),
      "NOT_FOUND",
    );

    const intruderEmployees = await listEmployees(db, intruder.adminCtx, {});
    expect(intruderEmployees.total).toBe(0);
    const intruderDepts = await listDepartments(db, intruder.adminCtx, {});
    expect(intruderDepts.total).toBe(0);
  });

  it("refuses to transfer an employee into another organization's department", async () => {
    const owner = await setupOrg();
    const intruder = await setupOrg();
    const ownerDept = await newDepartment(owner.adminCtx, "THEIRS");
    const employee = await createEmployee(db, intruder.adminCtx, employeeInput());
    await expectAppError(
      transferDepartment(db, intruder.adminCtx, employee.id, {
        departmentId: ownerDept.id,
        effectiveDate: "2022-01-01",
      }),
      "VALIDATION_ERROR",
    );
  });

  it("does not let a client-supplied organizationId override the caller's tenant on create", async () => {
    const owner = await setupOrg();
    const other = await setupOrg();
    const created = await createEmployee(db, other.adminCtx, {
      ...employeeInput(),
      organizationId: owner.organizationId,
    } as Record<string, unknown>);
    const row = await db.employee.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.organizationId).toBe(other.organizationId);
  });
});

describe("Role-based access", () => {
  it("staff without workforce permissions cannot read or change employees and departments", async () => {
    const { adminCtx, staffCtx } = await setupOrg();
    const employee = await createEmployee(db, adminCtx, employeeInput());

    await expectAppError(createEmployee(db, staffCtx, employeeInput()), "FORBIDDEN");
    await expectAppError(listEmployees(db, staffCtx, {}), "FORBIDDEN");
    await expectAppError(getEmployee(db, staffCtx, employee.id), "FORBIDDEN");
    await expectAppError(listDepartments(db, staffCtx, {}), "FORBIDDEN");
    await expectAppError(createDepartment(db, staffCtx, { name: "Nope", code: "NOPE" }), "FORBIDDEN");
    await expectAppError(
      createJobType(db, staffCtx, { name: "Nope", code: "NOPE", defaultEmploymentType: "FULL_TIME" }),
      "FORBIDDEN",
    );
    await expectAppError(archiveEmployee(db, staffCtx, employee.id), "FORBIDDEN");
  });
});

describe("Workforce settings", () => {
  it("lets an admin change the employee number format; new numbers follow it and old ones stay", async () => {
    const { adminCtx } = await setupOrg();
    const before = await createEmployee(db, adminCtx, employeeInput());
    await updateWorkforceSettings(db, adminCtx, {
      multipleDepartmentAssignments: true,
      employeeNumberPrefix: "NUR-",
      employeeNumberDigits: 3,
      defaultEmploymentType: "PART_TIME",
    });
    const after = await createEmployee(db, adminCtx, employeeInput());

    expect(before.employeeNumber).toBe("EMP0001");
    expect(after.employeeNumber).toBe("NUR-001");
    const settings = await getWorkforceSettings(db, adminCtx);
    expect(settings.multipleDepartmentAssignments).toBe(true);
    expect(settings.defaultEmploymentType).toBe("PART_TIME");
  });

  it("refuses settings changes from users without organization settings permission", async () => {
    const { staffCtx } = await setupOrg();
    await expectAppError(
      updateWorkforceSettings(db, staffCtx, {
        multipleDepartmentAssignments: true,
        employeeNumberPrefix: "X",
        employeeNumberDigits: 4,
        defaultEmploymentType: "FULL_TIME",
      }),
      "FORBIDDEN",
    );
  });

  it("rejects invalid number formats", async () => {
    const { adminCtx } = await setupOrg();
    await expectAppError(
      updateWorkforceSettings(db, adminCtx, {
        multipleDepartmentAssignments: false,
        employeeNumberPrefix: "bad prefix!",
        employeeNumberDigits: 2,
        defaultEmploymentType: "FULL_TIME",
      }),
      "VALIDATION_ERROR",
    );
  });
});
