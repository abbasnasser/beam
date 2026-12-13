import { redirect } from "next/navigation";

import { appConfig } from "@/config/app";

/** /workspace without an organization goes to the workspace picker. */
export default function WorkspaceIndexPage() {
  redirect(appConfig.routes.workspaces);
}
