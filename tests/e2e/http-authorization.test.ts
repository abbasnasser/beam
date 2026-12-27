/**
 * Server-side authorization over HTTP: requests are built by hand (no UI),
 * as an attacker would, against the running production build.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db/create-client";
import { SYSTEM_ROLES } from "@/lib/permissions/catalog";
import { provisionOrganization } from "@/server/services/provision-organization";

import { E2E_ORIGIN } from "../support/e2e-env";
import {
  addMember,
  createSuperAdmin,
  createUser,
  principal,
  randomPassword,
  uniqueSuffix,
} from "../support/fixtures";

let db: PrismaClient;

interface Account {
  email: string;
  password: string;
}

const accounts: Record<"superAdmin" | "adminA" | "staffA" | "suspended", Account> = {} as never;
let orgA: { slug: string };
let orgB: { slug: string };

/**
 * Signs in over HTTP. Each test client uses its own forwarded IP, because the
 * sign-in rate limit (5/min) is keyed by client IP.
 */
async function signIn(account: Account, ip = "198.51.100.10"): Promise<{ status: number; cookie: string }> {
  const response = await fetch(`${E2E_ORIGIN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: E2E_ORIGIN, "x-forwarded-for": ip },
    body: JSON.stringify({ email: account.email, password: account.password }),
  });
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return { status: response.status, cookie };
}

const sessions = new Map<string, Promise<{ status: number; cookie: string }>>();
/** One sign-in per account for the whole file. */
function session(account: Account) {
  if (!sessions.has(account.email)) {
    sessions.set(account.email, signIn(account));
  }
  return sessions.get(account.email)!;
}

async function api(path: string, init: RequestInit & { cookie?: string } = {}) {
  const { cookie, headers, ...rest } = init;
  return fetch(`${E2E_ORIGIN}${path}`, {
    ...rest,
    redirect: "manual",
    headers: { ...(cookie ? { cookie } : {}), ...(headers as Record<string, string>) },
  });
}

beforeAll(async () => {
  db = createPrismaClient({ connectionString: process.env.DATABASE_URL! });
  const superAdmin = await createSuperAdmin(db);
  accounts.superAdmin = superAdmin;
  const actor = await principal(db, superAdmin.id);

  const make = async () => {
    const suffix = uniqueSuffix();
    const password = randomPassword();
    const email = `admin-${suffix}@example.test`;
    const result = await provisionOrganization(
      actor,
      { name: `Factory ${suffix}`, admin: { name: `Admin ${suffix}`, email, password } },
      { db },
    );
    return { ...result, email, password };
  };
  const a = await make();
  const b = await make();
  orgA = a;
  orgB = b;
  accounts.adminA = { email: a.email, password: a.password };

  const staff = await createUser(db);
  await addMember(db, a.organizationId, staff.id, SYSTEM_ROLES.STAFF);
  accounts.staffA = staff;

  const suspended = await createUser(db);
  await db.user.update({ where: { id: suspended.id }, data: { status: "SUSPENDED" } });
  accounts.suspended = suspended;
});

afterAll(async () => {
  await db.$disconnect();
});

describe("authentication", () => {
  it("rejects anonymous API calls with 401", async () => {
    expect((await api(`/api/workspaces/${orgA.slug}/members`)).status).toBe(401);
    expect((await api("/api/platform/organizations")).status).toBe(401);
  });

  it("redirects anonymous page requests to login", async () => {
    const response = await api(`/workspace/${orgA.slug}`);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login");
  });

  it("issues an httpOnly, SameSite session cookie and never accepts sign-up", async () => {
    const response = await fetch(`${E2E_ORIGIN}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: E2E_ORIGIN, "x-forwarded-for": "198.51.100.20" },
      body: JSON.stringify(accounts.adminA),
    });
    expect(response.status).toBe(200);
    const sessionCookie = response.headers.getSetCookie().find((value) => value.startsWith("shiftpay."));
    expect(sessionCookie).toMatch(/HttpOnly/i);
    expect(sessionCookie).toMatch(/SameSite=Lax/i);

    const signUp = await fetch(`${E2E_ORIGIN}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: E2E_ORIGIN },
      body: JSON.stringify({
        email: `x-${uniqueSuffix()}@example.test`,
        password: randomPassword(),
        name: "X",
      }),
    });
    expect(signUp.ok).toBe(false);
  });

  it("refuses sign-in for a suspended account", async () => {
    expect((await signIn(accounts.suspended, "198.51.100.30")).status).toBe(403);
  });
});

describe("tenant isolation over HTTP", () => {
  it("lets an Organization Admin read their own organization", async () => {
    const { cookie } = await session(accounts.adminA);
    const response = await api(`/api/workspaces/${orgA.slug}/members`, { cookie });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { user: { email: string } }[] };
    expect(body.data.map((member) => member.user.email)).toContain(accounts.adminA.email);
  });

  it("returns 404 when the same admin targets another organization", async () => {
    const { cookie } = await session(accounts.adminA);
    expect((await api(`/api/workspaces/${orgB.slug}/members`, { cookie })).status).toBe(404);
    const patch = await api(`/api/workspaces/${orgB.slug}/settings`, {
      cookie,
      method: "PATCH",
      headers: { "content-type": "application/json", origin: E2E_ORIGIN },
      body: JSON.stringify({ timezone: "UTC", locale: "en", currency: "USD", weekStartsOn: 1 }),
    });
    expect(patch.status).toBe(404);
  });

  it("gives a Super Admin no implicit workspace access", async () => {
    const { cookie } = await session(accounts.superAdmin);
    expect((await api(`/api/workspaces/${orgA.slug}/members`, { cookie })).status).toBe(404);
  });
});

describe("permissions over HTTP", () => {
  it("blocks staff from administrative endpoints", async () => {
    const { cookie } = await session(accounts.staffA);
    expect((await api(`/api/workspaces/${orgA.slug}/members`, { cookie })).status).toBe(403);
    expect((await api(`/api/workspaces/${orgA.slug}/settings`, { cookie })).status).toBe(403);
    const patch = await api(`/api/workspaces/${orgA.slug}/settings`, {
      cookie,
      method: "PATCH",
      headers: { "content-type": "application/json", origin: E2E_ORIGIN },
      body: JSON.stringify({ timezone: "UTC", locale: "en", currency: "USD", weekStartsOn: 1 }),
    });
    expect(patch.status).toBe(403);
  });

  it("blocks organization admins from platform provisioning", async () => {
    const { cookie } = await session(accounts.adminA);
    const response = await api("/api/platform/organizations", {
      cookie,
      method: "POST",
      headers: { "content-type": "application/json", origin: E2E_ORIGIN },
      body: JSON.stringify({
        name: "Sneaky",
        admin: { name: "X", email: "x@example.test", password: randomPassword() },
      }),
    });
    expect(response.status).toBe(403);
  });

  it("lets a Super Admin provision, but only from the app's own origin", async () => {
    const { cookie } = await session(accounts.superAdmin);
    const body = JSON.stringify({
      name: `Hospital ${uniqueSuffix()}`,
      admin: { name: "Head Admin", email: `head-${uniqueSuffix()}@example.test`, password: randomPassword() },
    });
    const crossSite = await api("/api/platform/organizations", {
      cookie,
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body,
    });
    expect(crossSite.status).toBe(403);

    const created = await api("/api/platform/organizations", {
      cookie,
      method: "POST",
      headers: { "content-type": "application/json", origin: E2E_ORIGIN },
      body,
    });
    expect(created.status).toBe(201);
  });

  it("guards payroll reads, writes and the export", async () => {
    const send = { method: "POST", headers: { "content-type": "application/json", origin: E2E_ORIGIN } };
    const runs = `/api/workspaces/${orgA.slug}/payroll/runs`;
    const body = JSON.stringify({ year: 2026, month: 11 });
    expect((await api(`${runs}/${orgA.slug}/export`)).status).toBe(401);

    const staff = await session(accounts.staffA);
    expect((await api(runs, { cookie: staff.cookie })).status).toBe(403);
    expect((await api(runs, { ...send, body, cookie: staff.cookie })).status).toBe(403);

    const { cookie } = await session(accounts.adminA);
    expect((await api(`/api/workspaces/${orgB.slug}/payroll/runs`, { cookie })).status).toBe(404);
    expect((await api(runs, { ...send, body, cookie })).status).toBe(409); // no pay rules yet
    const rules = {
      overtimeMultiplier: "1.5",
      monthlyShortfallPolicy: "PAY_FULL",
      approvedLeavePaid: "yes",
      prorateFixedComponents: "yes",
    };
    const settings = `/api/workspaces/${orgA.slug}/payroll/settings`;
    expect(
      (await api(settings, { ...send, method: "PUT", body: JSON.stringify(rules), cookie })).status,
    ).toBe(200);
    const created = await api(runs, { ...send, body, cookie });
    expect(created.status).toBe(201);
    const { data } = (await created.json()) as { data: { id: string } };
    expect((await api(`${runs}/${data.id}`, { cookie })).status).toBe(200);
    expect((await api(`${runs}/${data.id}/export`, { cookie })).status).toBe(409); // not approved
  });

  it("returns field-level validation errors without internals", async () => {
    const { cookie } = await session(accounts.superAdmin);
    const response = await api("/api/platform/organizations", {
      cookie,
      method: "POST",
      headers: { "content-type": "application/json", origin: E2E_ORIGIN },
      body: JSON.stringify({ name: "", admin: { email: "not-an-email" } }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string; details: { fieldErrors: object } } };
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(Object.keys(body.error.details.fieldErrors)).toEqual(
      expect.arrayContaining(["name", "admin.email"]),
    );
  });
});

describe("rate limiting", () => {
  // Last: it exhausts the sign-in budget for this client for one minute.
  it("throttles repeated failed sign-ins", async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 8; attempt += 1) {
      statuses.push(
        (await signIn({ email: accounts.adminA.email, password: "wrong-password-123" }, "198.51.100.99"))
          .status,
      );
    }
    expect(statuses).toContain(429);
  });
});
