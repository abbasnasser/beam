import { getDb } from "@/lib/db";
import { AppError } from "@/lib/errors/app-error";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import { readEmployeeDocument } from "@/modules/documents/service";

/**
 * Serves one employee document. Tenant and permission checks run on every request.
 * Photos display inline; other files download. Nosniff stops browsers guessing types.
 */
export async function GET(
  _request: Request,
  ctx: RouteContext<"/workspace/[orgSlug]/employees/[employeeId]/documents/[documentId]">,
) {
  const { orgSlug, documentId } = await ctx.params;
  try {
    const tenant = await requireApiTenantContext(orgSlug);
    const document = await readEmployeeDocument(getDb(), tenant, documentId);
    const safeName = document.originalFileName.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || "document";
    const inline = document.kind === "PHOTO";
    return new Response(new Uint8Array(document.bytes), {
      headers: {
        "Content-Type": document.mimeType,
        "Content-Length": String(document.bytes.length),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safeName}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof AppError) {
      const status = error.code === "FORBIDDEN" ? 403 : error.code === "NOT_FOUND" ? 404 : 400;
      return new Response("Not available", { status });
    }
    return new Response("Not available", { status: 500 });
  }
}
