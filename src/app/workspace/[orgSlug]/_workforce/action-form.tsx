"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { FormState } from "@/lib/actions/form-state";

export interface FieldOption {
  value: string;
  label: string;
}

export interface FieldSpec {
  name: string;
  label: string;
  kind?:
    | "text"
    | "email"
    | "tel"
    | "date"
    | "number"
    | "textarea"
    | "select"
    | "checkbox"
    | "user"
    | "file"
    | "password";
  /** For file fields: accepted MIME types, e.g. "application/pdf,image/*". */
  accept?: string;
  options?: readonly FieldOption[];
  defaultValue?: string | boolean;
  hint?: string;
  required?: boolean;
  placeholder?: string;
  /** Spans both columns on wide screens. */
  wide?: boolean;
}

interface ActionFormProps {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  title?: string;
  description?: string;
  fields?: readonly FieldSpec[];
  submitLabel: string;
  variant?: "default" | "destructive" | "outline";
  disabled?: boolean;
  footerNote?: string;
}

/**
 * Generic form bound to a server action. Field errors come back from the
 * service's validation and are shown next to their inputs.
 */
export function ActionForm({
  action,
  title,
  description,
  fields = [],
  submitLabel,
  variant = "default",
  disabled = false,
  footerNote,
}: ActionFormProps) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(action, {});
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction}>
      <Card>
        {title ? (
          <CardHeader>
            <CardTitle>{title}</CardTitle>
            {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
          </CardHeader>
        ) : null}
        <CardContent className="flex flex-col gap-4">
          {state.message ? (
            <Alert variant={state.status === "error" ? "destructive" : "default"}>
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
          ) : null}
          {fields.length ? (
            <fieldset disabled={disabled || pending} className="grid gap-4 sm:grid-cols-2">
              {fields.map((field) => (
                <FieldControl key={field.name} field={field} errors={errors[field.name]} />
              ))}
            </fieldset>
          ) : null}
        </CardContent>
        <CardFooter className="justify-between gap-4">
          {footerNote ? <p className="text-xs text-muted-foreground">{footerNote}</p> : <span />}
          <Button type="submit" variant={variant} disabled={disabled || pending}>
            {pending ? "Saving…" : submitLabel}
          </Button>
        </CardFooter>
      </Card>
    </form>
  );
}

const inputClass =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

export function FieldControl({ field, errors }: { field: FieldSpec; errors?: readonly string[] }) {
  const id = field.name;
  const describedBy = errors?.length ? `${id}-error` : field.hint ? `${id}-hint` : undefined;
  const wrapper = field.wide ? "sm:col-span-2" : "";
  const error = errors?.length ? (
    <p id={`${id}-error`} className="text-sm text-destructive">
      {errors.join(" ")}
    </p>
  ) : field.hint ? (
    <p id={`${id}-hint`} className="text-xs text-muted-foreground">
      {field.hint}
    </p>
  ) : null;

  if (field.kind === "checkbox") {
    return (
      <div className={`flex flex-col gap-2 ${wrapper}`}>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            id={id}
            name={field.name}
            defaultChecked={field.defaultValue === true}
            aria-describedby={describedBy}
            className="size-4 accent-primary"
          />
          {field.label}
        </label>
        {error}
      </div>
    );
  }

  if (field.kind === "select" || field.kind === "user") {
    return (
      <div className={`flex flex-col gap-2 ${wrapper}`}>
        <Label htmlFor={id}>{field.label}</Label>
        <select
          id={id}
          name={field.name}
          defaultValue={typeof field.defaultValue === "string" ? field.defaultValue : ""}
          required={field.required}
          aria-invalid={errors?.length ? true : undefined}
          aria-describedby={describedBy}
          className={inputClass}
        >
          <option value="">{field.placeholder ?? "Not set"}</option>
          {field.options?.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {error}
      </div>
    );
  }

  if (field.kind === "textarea") {
    return (
      <div className={`flex flex-col gap-2 ${wrapper}`}>
        <Label htmlFor={id}>{field.label}</Label>
        <Textarea
          id={id}
          name={field.name}
          defaultValue={typeof field.defaultValue === "string" ? field.defaultValue : ""}
          required={field.required}
          aria-invalid={errors?.length ? true : undefined}
          aria-describedby={describedBy}
        />
        {error}
      </div>
    );
  }

  if (field.kind === "file") {
    return (
      <div className={`flex flex-col gap-2 ${wrapper}`}>
        <Label htmlFor={id}>{field.label}</Label>
        <input
          id={id}
          name={field.name}
          type="file"
          accept={field.accept}
          required={field.required}
          aria-invalid={errors?.length ? true : undefined}
          aria-describedby={describedBy}
          className="text-sm file:mr-3 file:rounded-lg file:border file:bg-transparent file:px-3 file:py-1.5"
        />
        {error}
      </div>
    );
  }

  return (
    <div className={`flex flex-col gap-2 ${wrapper}`}>
      <Label htmlFor={id}>{field.label}</Label>
      <Input
        id={id}
        name={field.name}
        type={field.kind ?? "text"}
        defaultValue={typeof field.defaultValue === "string" ? field.defaultValue : ""}
        required={field.required}
        placeholder={field.placeholder}
        aria-invalid={errors?.length ? true : undefined}
        aria-describedby={describedBy}
      />
      {error}
    </div>
  );
}
