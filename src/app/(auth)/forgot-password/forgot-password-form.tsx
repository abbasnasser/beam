"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";

import { FormField } from "@/components/shared/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { appConfig } from "@/config/app";
import { authClient } from "@/lib/auth/client";

export function ForgotPasswordForm() {
  const [state, setState] = useState<"idle" | "pending" | "sent" | "limited">("idle");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState("pending");
    const form = new FormData(event.currentTarget);
    const { error } = await authClient.requestPasswordReset({
      email: String(form.get("email") ?? "").trim(),
      redirectTo: appConfig.routes.resetPassword,
    });
    // Same message whether or not the account exists (no account enumeration).
    setState(error?.status === 429 ? "limited" : "sent");
  }

  if (state === "sent") {
    return (
      <div className="flex flex-col gap-4">
        <Alert>
          <AlertDescription>
            If an account exists for that email, a reset link is on its way. The link expires in one hour.
          </AlertDescription>
        </Alert>
        <Button render={<Link href={appConfig.routes.login} />} nativeButton={false} variant="outline">
          Back to sign in
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {state === "limited" ? (
        <Alert variant="destructive">
          <AlertDescription>Too many requests. Try again in a few minutes.</AlertDescription>
        </Alert>
      ) : null}
      <FormField label="Email" name="email" type="email" autoComplete="email" required autoFocus />
      <Button type="submit" disabled={state === "pending"} className="w-full">
        {state === "pending" ? "Sending…" : "Send reset link"}
      </Button>
      <Link
        href={appConfig.routes.login}
        className="text-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        Back to sign in
      </Link>
    </form>
  );
}
