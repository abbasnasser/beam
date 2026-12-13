import type { Metadata } from "next";
import { UsersIcon } from "lucide-react";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";

export const metadata: Metadata = { title: "Workspace overview" };

export default function WorkspaceOverviewPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Workspace overview"
        description="Your organization's people, schedules, attendance and payroll."
        breadcrumbs={[{ label: "Workspace" }]}
      />
      <EmptyState
        icon={UsersIcon}
        title="No workspace features yet"
        description="Organization administration and workforce management arrive in later phases."
      />
    </PageContainer>
  );
}
