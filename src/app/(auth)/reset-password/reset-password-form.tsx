"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { FormField } from "@/components/shared/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { appConfig } from "@/config/app";
import { authClient } from "@/lib/auth/client";
import { PASSWORD_POLICY } from "@/lib/auth/constants";

export function ResetPasswordForm() {
  const token = useSearchParams().get("token");
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "pending" | "done">("idle");

  if (!token) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          This reset link is invalid or has expired.{" "}
          <Link href={appConfig.routes.forgotPassword} className="underline">
            Request a new one
          </Link>
          .
        </AlertDescription>
      </Alert>
    );
  }

  if (state === "done") {
    return (
      <div className="flex flex-col gap-4">
        <Alert>
          <AlertDescription>Your password has been changed. Sign in with your new password.</AlertDescription>
        </Alert>
        <Button render={<Link href={appConfig.routes.login} />} nativeButton={false}>
          Sign in
        </Button>
      </div>
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    if (password !== String(form.get("confirm") ?? "")) {
      setError("The passwords do not match.");
      return;
    }
    setState("pending");
    const { error: resetError } = await authClient.resetPassword({ newPassword: password, token: token! });
    if (resetError) {
      setState("idle");
      setError(
        resetError.status === 429
          ? "Too many attempts. Try again in a few minutes."
          : "This reset link is invalid or has expired, or the password does not meet the requirements.",
      );
      return;
    }
    setState("done");
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <FormField
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={PASSWORD_POLICY.minLength}
        maxLength={PASSWORD_POLICY.maxLength}
        hint={`At least ${PASSWORD_POLICY.minLength} characters.`}
        required
      />
      <FormField
        label="Confirm new password"
        name="confirm"
        type="password"
        autoComplete="new-password"
        required
      />
      <Button type="submit" disabled={state === "pending"} className="w-full">
        {state === "pending" ? "Saving…" : "Change password"}
      </Button>
    </form>
  );
}
