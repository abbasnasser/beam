import type { ComponentProps } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface FormFieldProps extends ComponentProps<typeof Input> {
  label: string;
  name: string;
  hint?: string;
  errors?: readonly string[];
}

/** Label + input + hint/error text with the ARIA wiring done once. */
export function FormField({ label, name, hint, errors, id, ...inputProps }: FormFieldProps) {
  const fieldId = id ?? name;
  const describedBy = errors?.length ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined;
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={fieldId}>{label}</Label>
      <Input
        id={fieldId}
        name={name}
        aria-invalid={errors?.length ? true : undefined}
        aria-describedby={describedBy}
        {...inputProps}
      />
      {errors?.length ? (
        <p id={`${fieldId}-error`} className="text-sm text-destructive">
          {errors.join(" ")}
        </p>
      ) : hint ? (
        <p id={`${fieldId}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
