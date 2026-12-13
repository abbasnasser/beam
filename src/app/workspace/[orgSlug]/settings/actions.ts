"use server";

import { revalidatePath } from "next/cache";

import { getRequestMeta } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isAppError } from "@/lib/errors";
import { logger } from "@/lib/logging";
import { requireApiTenantContext } from "@/lib/tenancy/server";
import type { FieldErrors } from "@/lib/validation";
import { updateOrganizationSettings } from "@/modules/organizations/service";

export interface SettingsFormState {
  status?: "saved" | "error";
  message?: string;
  fieldErrors?: FieldErrors;
}

/**
 * The organization comes from the slug bound on the server component, and is
 * re-verified against the caller's membership here; the permission check
 * (organization.settings:update) runs inside the service.
 */
export async function updateSettingsAction(
  orgSlug: string,
  _previous: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  try {
    const ctx = await requireApiTenantContext(orgSlug);
    await updateOrganizationSettings(
      getDb(),
      ctx,
      {
        timezone: formData.get("timezone"),
        locale: formData.get("locale"),
        currency: formData.get("currency"),
        weekStartsOn: formData.get("weekStartsOn"),
      },
      await getRequestMeta(),
    );
    revalidatePath(`/workspace/${ctx.organizationSlug}/settings`);
    return { status: "saved", message: "Settings saved." };
  } catch (error) {
    if (isAppError(error) && error.code !== "INTERNAL_ERROR") {
      const details = error.details as { fieldErrors?: FieldErrors } | undefined;
      return { status: "error", message: error.message, fieldErrors: details?.fieldErrors };
    }
    logger.error("Updating organization settings failed", { error });
    return { status: "error", message: "Settings could not be saved. Try again." };
  }
}
