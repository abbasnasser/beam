import { connection } from "next/server";

import { getRequestMeta, requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { handleRouteError } from "@/lib/errors";
import { assertSameOrigin, readJsonBody } from "@/lib/security/origin";
import { listOrganizations } from "@/modules/organizations/service";
import { provisionOrganization } from "@/server/services/provision-organization";

/** GET: list organizations. Requires platform.organizations:read. */
export async function GET(): Promise<Response> {
  await connection();
  try {
    const user = await requireApiUser();
    const organizations = await listOrganizations(getDb(), user);
    return Response.json({ data: organizations });
  } catch (error) {
    return handleRouteError(error, { route: "GET /api/platform/organizations" });
  }
}

/** POST: provision an organization. Requires platform.organizations:create. */
export async function POST(request: Request): Promise<Response> {
  await connection();
  try {
    assertSameOrigin(request);
    const user = await requireApiUser();
    const body = await readJsonBody(request);
    const result = await provisionOrganization(user, body, {
      db: getDb(),
      requestMeta: await getRequestMeta(),
    });
    return Response.json({ data: result }, { status: 201 });
  } catch (error) {
    return handleRouteError(error, { route: "POST /api/platform/organizations" });
  }
}
