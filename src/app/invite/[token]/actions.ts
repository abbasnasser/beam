"use server";

import { redirect } from "next/navigation";

import { appConfig } from "@/config/app";
import type { FormState } from "@/lib/actions/form-state";
import { getCurrentUser, getRequestMeta } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { AppError } from "@/lib/errors/app-error";
import { acceptEmployeeInvitation, setInvitationPassword } from "@/modules/invitations/service";

export async function acceptInvitationAction(token: string, _previous: FormState): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect(`${appConfig.routes.login}?next=${encodeURIComponent(`/invite/${token}`)}`);

  let organizationSlug: string;
  try {
    const meta = await getRequestMeta();
    ({ organizationSlug } = await acceptEmployeeInvitation(getDb(), user.userId, token, meta));
  } catch (error) {
    return {
      status: "error",
      message: error instanceof AppError ? error.message : "This invitation could not be accepted.",
    };
  }
  redirect(`${appConfig.routes.workspace}/${organizationSlug}/me`);
}

/** Sets the password for a new account, then sends the person to sign in and accept. */
export async function setPasswordAction(
  token: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirmPassword") ?? "");
  if (password !== confirm) {
    return { status: "error", fieldErrors: { confirmPassword: ["The passwords do not match."] } };
  }
  try {
    await setInvitationPassword(getDb(), token, { password });
  } catch (error) {
    return {
      status: "error",
      message: error instanceof AppError ? error.message : "The password could not be set.",
    };
  }
  redirect(`${appConfig.routes.login}?next=${encodeURIComponent(`/invite/${token}`)}`);
}
