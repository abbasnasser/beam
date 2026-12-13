"use client";

import { useActionState } from "react";

import { FormField } from "@/components/shared/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";

import { updateSettingsAction, type SettingsFormState } from "./actions";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

interface SettingsFormProps {
  orgSlug: string;
  canEdit: boolean;
  initial: { timezone: string; locale: string; currency: string; weekStartsOn: string };
}

export function SettingsForm({ orgSlug, canEdit, initial }: SettingsFormProps) {
  const [state, formAction, pending] = useActionState<SettingsFormState, FormData>(
    updateSettingsAction.bind(null, orgSlug),
    {},
  );
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction}>
      <Card>
        <CardHeader>
          <CardTitle>Regional defaults</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {state.message ? (
            <Alert variant={state.status === "error" ? "destructive" : "default"}>
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
          ) : null}
          <fieldset disabled={!canEdit || pending} className="flex flex-col gap-4">
            <FormField
              label="Time zone"
              name="timezone"
              defaultValue={initial.timezone}
              hint="IANA time zone, e.g. Europe/London."
              errors={errors.timezone}
            />
            <FormField label="Locale" name="locale" defaultValue={initial.locale} errors={errors.locale} />
            <FormField
              label="Currency"
              name="currency"
              defaultValue={initial.currency}
              maxLength={3}
              hint="Three-letter ISO 4217 code."
              errors={errors.currency}
            />
            <div className="flex flex-col gap-2">
              <Label htmlFor="weekStartsOn">Week starts on</Label>
              <select
                id="weekStartsOn"
                name="weekStartsOn"
                defaultValue={initial.weekStartsOn}
                className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              >
                {WEEKDAYS.map((day, index) => (
                  <option key={day} value={index}>
                    {day}
                  </option>
                ))}
              </select>
            </div>
          </fieldset>
        </CardContent>
        <CardFooter className="justify-between gap-4">
          <p className="text-xs text-muted-foreground">
            {canEdit
              ? "Changes are recorded in the audit log."
              : "You can view these settings but not change them."}
          </p>
          {canEdit ? (
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save changes"}
            </Button>
          ) : null}
        </CardFooter>
      </Card>
    </form>
  );
}
