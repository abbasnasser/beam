import type { Metadata } from "next";
import { Building2Icon } from "lucide-react";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";

export const metadata: Metadata = { title: "Platform overview" };

export default function PlatformOverviewPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Platform overview"
        description="Manage organization workspaces, plans and platform settings."
        breadcrumbs={[{ label: "Platform" }]}
      />
      <EmptyState
        icon={Building2Icon}
        title="No platform features yet"
        description="Organization provisioning and plan management arrive in the platform administration phase."
      />
    </PageContainer>
  );
}
