"use server";

import { redirect } from "next/navigation";

import { appConfig } from "@/config/app";
import type { FormState } from "@/lib/actions/form-state";
import { getCurrentUser, getRequestMeta } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { AppError } from "@/lib/errors/app-error";
import { acceptEmployeeInvitation } from "@/modules/invitations/service";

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
