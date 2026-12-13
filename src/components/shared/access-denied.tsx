import { LockIcon } from "lucide-react";

import { EmptyState } from "./empty-state";

/** Shown when the caller is signed in but lacks the permission for a page. */
export function AccessDenied({
  description = "You do not have permission to view this page. Ask an administrator if you need access.",
}: {
  description?: string;
}) {
  return <EmptyState icon={LockIcon} title="Access denied" description={description} />;
}
