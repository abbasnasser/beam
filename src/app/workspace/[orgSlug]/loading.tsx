import { PageContainer } from "@/components/layout/page-container";
import { LoadingState } from "@/components/shared/loading-state";

export default function WorkspaceLoading() {
  return (
    <PageContainer>
      <LoadingState />
    </PageContainer>
  );
}
