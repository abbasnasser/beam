import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { appConfig } from "@/config/app";
import { getCurrentUser } from "@/lib/auth/session";
import { redirect } from "next/navigation";

import { ActionForm } from "../../workspace/[orgSlug]/_workforce/action-form";
import { acceptInvitationAction } from "./actions";

export const metadata: Metadata = { title: `Accept invitation · ${appConfig.name}` };

export default async function AcceptInvitationPage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`${appConfig.routes.login}?next=${encodeURIComponent(`/invite/${token}`)}`);

  return (
    <PageContainer width="narrow">
      <PageHeader
        title="Accept your invitation"
        description="Linking connects your employee record to this account."
      />
      <ActionForm
        action={acceptInvitationAction.bind(null, token)}
        title="Join the workspace"
        description={`You are signed in as ${user.email}. The invitation must have been sent to this address.`}
        submitLabel="Accept invitation"
      />
    </PageContainer>
  );
}
