"use client";

import { useState } from "react";
import { MenuIcon } from "lucide-react";

import { BrandMark } from "@/components/shared/brand-mark";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { NavigationKey } from "@/config/navigation";

import { SidebarNav } from "./sidebar-nav";

interface MobileNavProps {
  navigation: NavigationKey;
  basePath: string;
  caption?: string;
  permissions?: readonly string[];
}

/** Slide-over navigation for screens below the lg breakpoint. */
export function MobileNav({ navigation, basePath, caption, permissions }: MobileNavProps) {
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={<Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open navigation" />}
      >
        <MenuIcon />
      </SheetTrigger>
      <SheetContent side="left" className="w-72 bg-sidebar p-0">
        <SheetHeader className="border-b border-sidebar-border px-5 py-4">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <BrandMark caption={caption} />
        </SheetHeader>
        <div className="px-3 py-2">
          <SidebarNav
            navigation={navigation}
            basePath={basePath}
            permissions={permissions}
            onNavigate={() => setOpen(false)}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}
