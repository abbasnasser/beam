"use client";

import Link from "next/link";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { appConfig } from "@/config/app";

import type { WorkspaceOption } from "./types";

interface WorkspaceSwitcherProps {
  current: WorkspaceOption;
  /** Only organizations where the user has an active membership. */
  workspaces: readonly WorkspaceOption[];
}

/**
 * Organization context selector. Switching is plain navigation to another
 * /workspace/<slug> URL; the server re-verifies membership on every request.
 */
export function WorkspaceSwitcher({ current, workspaces }: WorkspaceSwitcherProps) {
  if (workspaces.length <= 1) {
    return <span className="truncate text-sm font-semibold">{current.name}</span>;
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="outline" className="h-9 max-w-64 justify-between gap-2" />}
        aria-label="Switch workspace"
      >
        <span className="truncate">{current.name}</span>
        <ChevronsUpDownIcon className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {workspaces.map((workspace) => (
            <DropdownMenuItem
              key={workspace.slug}
              render={<Link href={`${appConfig.routes.workspace}/${workspace.slug}`} />}
            >
              <span className="flex-1 truncate">{workspace.name}</span>
              {workspace.slug === current.slug ? <CheckIcon className="text-primary" /> : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
