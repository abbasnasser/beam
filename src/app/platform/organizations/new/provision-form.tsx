"use client";

import { useActionState } from "react";

import { FormField } from "@/components/shared/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PASSWORD_POLICY } from "@/lib/auth/constants";

import { provisionOrganizationAction, type ProvisionFormState } from "./actions";

export function ProvisionOrganizationForm() {
  const [state, formAction, pending] = useActionState<ProvisionFormState, FormData>(
    provisionOrganizationAction,
    {},
  );
  const errors = state.fieldErrors ?? {};
  const values = state.values ?? {};

  return (
    <form action={formAction} className="flex flex-col gap-6">
      {state.message ? (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Organization</CardTitle>
          <CardDescription>The workspace URL uses the slug and cannot be changed later.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FormField label="Name" name="name" required defaultValue={values.name} errors={errors.name} />
          <FormField
            label="Slug"
            name="slug"
            placeholder="generated from the name"
            hint="Lowercase letters, numbers and hyphens. Leave empty to generate one."
            defaultValue={values.slug}
            errors={errors.slug}
          />
          <FormField
            label="Time zone"
            name="timezone"
            placeholder="UTC"
            hint="IANA time zone, e.g. Europe/London or Asia/Beirut."
            defaultValue={values.timezone}
            errors={errors.timezone}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>First administrator</CardTitle>
          <CardDescription>
            Gets the Organization Admin role in this organization only. If an account already exists for the
            email, it is linked and its password is not changed.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FormField
            label="Full name"
            name="adminName"
            required
            defaultValue={values.adminName}
            errors={errors["admin.name"]}
          />
          <FormField
            label="Email"
            name="adminEmail"
            type="email"
            required
            autoComplete="off"
            defaultValue={values.adminEmail}
            errors={errors["admin.email"]}
          />
          <FormField
            label="Initial password"
            name="adminPassword"
            type="password"
            autoComplete="new-password"
            minLength={PASSWORD_POLICY.minLength}
            hint={`Required for a new account. At least ${PASSWORD_POLICY.minLength} characters. Share it securely; the administrator can change it with "Forgot password".`}
            errors={errors["admin.password"]}
          />
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Creating…" : "Create organization"}
        </Button>
      </div>
    </form>
  );
}
