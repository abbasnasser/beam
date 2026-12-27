import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { LoadingState } from "@/components/shared/loading-state";
import { appConfig } from "@/config/app";
import { PASSWORD_POLICY } from "@/lib/auth/constants";
import { getCurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { inspectInvitation } from "@/modules/invitations/service";

import { ActionForm } from "../../workspace/[orgSlug]/_workforce/action-form";
import { acceptInvitationAction, setPasswordAction } from "./actions";

export const metadata: Metadata = { title: `Invitation · ${appConfig.name}` };

const MESSAGES: Record<string, string> = {
  invalid: "This invitation link is not valid.",
  used: "This invitation has already been used. Sign in to your workspace.",
  revoked: "This invitation was cancelled. Ask your administrator for a new one.",
  expired: "This invitation has expired. Ask your administrator for a new one.",
};

export default function InvitationPage({ params }: PageProps<"/invite/[token]">) {
  return (
    <Suspense fallback={<LoadingState label="Opening your invitation" />}>
      <Invitation params={params} />
    </Suspense>
  );
}

async function Invitation({ params }: Pick<PageProps<"/invite/[token]">, "params">) {
  const { token } = await params;
  const invitation = await inspectInvitation(getDb(), token);

  if (invitation.state !== "valid") {
    return (
      <PageContainer width="narrow">
        <PageHeader title="Invitation" />
        <div className="rounded-2xl border border-dashed bg-card p-6 text-sm text-muted-foreground">
          {MESSAGES[invitation.state]}
        </div>
      </PageContainer>
    );
  }

  if (invitation.needsPassword) {
    return (
      <PageContainer width="narrow">
        <PageHeader
          title="Welcome"
          description={`You have been invited to join ${invitation.organizationName}.`}
        />
        <ActionForm
          action={setPasswordAction.bind(null, token)}
          title="Choose your password"
          description={`This creates your login for ${invitation.email}. Use at least ${PASSWORD_POLICY.minLength} characters.`}
          submitLabel="Set password"
          fields={[
            { name: "password", label: "Password", kind: "password", required: true },
            { name: "confirmPassword", label: "Confirm password", kind: "password", required: true },
          ]}
        />
      </PageContainer>
    );
  }

  const user = await getCurrentUser();
  if (!user) redirect(`${appConfig.routes.login}?next=${encodeURIComponent(`/invite/${token}`)}`);

  return (
    <PageContainer width="narrow">
      <PageHeader title="Accept your invitation" description={`Join ${invitation.organizationName}.`} />
      <ActionForm
        action={acceptInvitationAction.bind(null, token)}
        title="Join the workspace"
        description={`You are signed in as ${user.email}. The invitation must have been sent to this address.`}
        submitLabel="Accept invitation"
      />
    </PageContainer>
  );
}
