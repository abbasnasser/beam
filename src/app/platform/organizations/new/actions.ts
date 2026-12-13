"use server";

import { redirect } from "next/navigation";

import { appConfig } from "@/config/app";
import { getRequestMeta, requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { isAppError } from "@/lib/errors";
import { logger } from "@/lib/logging";
import type { FieldErrors } from "@/lib/validation";
import { provisionOrganization } from "@/server/services/provision-organization";

export interface ProvisionFormState {
  message?: string;
  fieldErrors?: FieldErrors;
  values?: Record<string, string>;
}

/**
 * Server Action behind the "New organization" form. Authorization happens
 * inside provisionOrganization (platform.organizations:create), so a forged
 * POST to this action is rejected exactly like the UI would be.
 */
export async function provisionOrganizationAction(
  _previous: ProvisionFormState,
  formData: FormData,
): Promise<ProvisionFormState> {
  const value = (key: string) => String(formData.get(key) ?? "");
  const values = {
    name: value("name"),
    slug: value("slug"),
    timezone: value("timezone"),
    adminName: value("adminName"),
    adminEmail: value("adminEmail"),
  };

  let slug: string;
  try {
    const user = await requireApiUser();
    const result = await provisionOrganization(
      user,
      {
        name: values.name,
        slug: values.slug,
        timezone: values.timezone || undefined,
        admin: { name: values.adminName, email: values.adminEmail, password: value("adminPassword") },
      },
      { db: getDb(), requestMeta: await getRequestMeta() },
    );
    slug = result.slug;
  } catch (error) {
    if (isAppError(error) && error.code !== "INTERNAL_ERROR") {
      const details = error.details as { fieldErrors?: FieldErrors } | undefined;
      return { message: error.message, fieldErrors: details?.fieldErrors, values };
    }
    logger.error("Organization provisioning failed", { error });
    return { message: "The organization could not be created. Nothing was saved. Try again.", values };
  }

  redirect(`${appConfig.routes.platform}/organizations#${encodeURIComponent(slug)}`);
}
