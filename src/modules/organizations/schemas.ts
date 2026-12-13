import { z } from "zod";

import { PASSWORD_POLICY } from "@/lib/auth/constants";
import { emailSchema, slugSchema } from "@/lib/validation";

/** Slugs that would collide with routes or look official. */
export const RESERVED_SLUGS = new Set([
  "admin",
  "api",
  "app",
  "auth",
  "help",
  "login",
  "logout",
  "new",
  "platform",
  "settings",
  "shiftpay",
  "support",
  "system",
  "www",
  "workspace",
  "workspaces",
]);

export const organizationSlugSchema = slugSchema.refine((slug) => !RESERVED_SLUGS.has(slug), {
  message: "This slug is reserved. Choose another.",
});

const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz) || tz === "UTC", "Unknown time zone.");

export const provisionOrganizationSchema = z.object({
  name: z.string().trim().min(2, "Enter the organization name.").max(120),
  /** Optional: derived from the name when empty. */
  slug: z.preprocess((value) => (value === "" ? undefined : value), organizationSlugSchema.optional()),
  timezone: timezoneSchema.default("UTC"),
  admin: z.object({
    name: z.string().trim().min(2, "Enter the administrator's name.").max(120),
    email: emailSchema,
    /** Required only when no account exists yet for this email. */
    password: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z
        .string()
        .min(PASSWORD_POLICY.minLength, `Use at least ${PASSWORD_POLICY.minLength} characters.`)
        .max(PASSWORD_POLICY.maxLength)
        .optional(),
    ),
  }),
});

export type ProvisionOrganizationInput = z.input<typeof provisionOrganizationSchema>;
export type ProvisionOrganizationData = z.output<typeof provisionOrganizationSchema>;

export const updateOrganizationSettingsSchema = z.object({
  timezone: timezoneSchema,
  locale: z.string().trim().min(2).max(35),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a three-letter ISO 4217 code."),
  weekStartsOn: z.coerce.number().int().min(0).max(6),
});

export type UpdateOrganizationSettingsData = z.output<typeof updateOrganizationSettingsSchema>;
