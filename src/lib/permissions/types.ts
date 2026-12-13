/**
 * Permission boundary types.
 *
 * Permissions are named `<resource>:<action>` (e.g. `members:invite`) and are
 * checked centrally on the server. Hiding a button is a UX nicety, never an
 * authorization control.
 *
 * Two independent scopes exist:
 * - platform: ShiftPay operators managing the SaaS itself.
 * - organization: users acting inside one organization workspace.
 * A platform role never implies access to an organization's data, and an
 * organization role never grants platform access.
 */
export type PermissionScope = "platform" | "organization";

export type PermissionKey = `${string}:${string}`;
