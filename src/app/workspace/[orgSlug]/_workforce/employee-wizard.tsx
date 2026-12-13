"use client";

import { useActionState, useRef, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import type { FormState } from "@/lib/actions/form-state";

import { FieldControl, type FieldSpec } from "./action-form";

export interface WizardStep {
  title: string;
  description: string;
  fields: FieldSpec[];
}

interface EmployeeWizardProps {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  steps: WizardStep[];
  submitLabel: string;
  footerNote?: string;
}

/**
 * Multi-step employee form. Every step stays mounted, so one submit sends all
 * fields. Each step is checked in the browser before moving on, and server
 * errors jump back to the step that holds the first failing field.
 */
export function EmployeeWizard({ action, steps, submitLabel, footerNote }: EmployeeWizardProps) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(action, {});
  const [step, setStep] = useState(0);
  const stepRefs = useRef<(HTMLDivElement | null)[]>([]);
  const isLast = step === steps.length - 1;
  const errors = state.fieldErrors ?? {};

  // When the server rejects a field, jump to the step that holds it. This is
  // done during render (not in an effect) so it runs once per new server state.
  const [seenState, setSeenState] = useState(state);
  if (state !== seenState) {
    setSeenState(state);
    const failing = Object.keys(state.fieldErrors ?? {});
    const index = failing.length
      ? steps.findIndex((item) => item.fields.some((field) => failing.includes(field.name)))
      : -1;
    if (index >= 0) setStep(index);
  }

  function goNext() {
    const container = stepRefs.current[step];
    const invalid = container
      ? Array.from(
          container.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
            "input,select,textarea",
          ),
        ).find((element) => !element.checkValidity())
      : undefined;
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    setStep((current) => Math.min(current + 1, steps.length - 1));
  }

  const current = steps[step];

  return (
    <form action={formAction}>
      <Card>
        <CardHeader>
          <CardTitle>{current?.title}</CardTitle>
          <p className="text-sm text-muted-foreground">
            Step {step + 1} of {steps.length}. {current?.description}
          </p>
          <ol className="mt-2 flex gap-2 text-xs text-muted-foreground" aria-label="Steps">
            {steps.map((item, index) => (
              <li
                key={item.title}
                aria-current={index === step ? "step" : undefined}
                className={
                  index === step ? "font-medium text-foreground" : index < step ? "text-foreground" : ""
                }
              >
                {index + 1}. {item.title}
                {index < steps.length - 1 ? <span className="px-1">/</span> : null}
              </li>
            ))}
          </ol>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {state.message ? (
            <Alert variant={state.status === "error" ? "destructive" : "default"}>
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
          ) : null}
          {steps.map((item, index) => (
            <div
              key={item.title}
              ref={(element) => {
                stepRefs.current[index] = element;
              }}
              hidden={index !== step}
            >
              <fieldset disabled={pending} className="grid gap-4 sm:grid-cols-2">
                {item.fields.map((field) => (
                  <FieldControl key={field.name} field={field} errors={errors[field.name]} />
                ))}
                {index === steps.length - 1 ? (
                  <p className="text-sm text-muted-foreground sm:col-span-2">
                    Check the details on the previous steps. Use Back to change anything. Create the employee
                    when everything looks right. A login account can be linked later.
                  </p>
                ) : null}
              </fieldset>
            </div>
          ))}
        </CardContent>
        <CardFooter className="justify-between gap-4">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={step === 0 || pending}
              onClick={() => setStep((c) => c - 1)}
            >
              Back
            </Button>
            {!isLast ? (
              <Button type="button" onClick={goNext} disabled={pending}>
                Next
              </Button>
            ) : null}
            {isLast ? (
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : submitLabel}
              </Button>
            ) : null}
          </div>
          {footerNote ? <p className="text-xs text-muted-foreground">{footerNote}</p> : null}
        </CardFooter>
      </Card>
    </form>
  );
}
