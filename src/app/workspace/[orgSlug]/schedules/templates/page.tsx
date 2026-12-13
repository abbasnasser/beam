import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { AccessDenied } from "@/components/shared/access-denied";
import { StatusBadge } from "@/components/shared/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { hasTenantPermission, PERMISSIONS } from "@/lib/permissions";
import { getTenantContext } from "@/lib/tenancy/server";
import { listShiftTemplates } from "@/modules/scheduling/service";

import { ActionForm } from "../../_workforce/action-form";
import { createTemplateAction } from "../../_scheduling/actions";

export const metadata: Metadata = { title: `Shift templates · ${appConfig.name}` };

const SHIFT_TYPES = [
  { value: "DAY", label: "Day" },
  { value: "NIGHT", label: "Night" },
  { value: "OVERNIGHT", label: "Overnight (crosses midnight)" },
  { value: "CUSTOM", label: "Custom" },
  { value: "FLEXIBLE", label: "Flexible" },
  { value: "NON_WORKING", label: "Non-working" },
];

export default async function ShiftTemplatesPage({
  params,
}: PageProps<"/workspace/[orgSlug]/schedules/templates">) {
  const { orgSlug } = await params;
  const ctx = await getTenantContext(orgSlug);
  const crumbs = [
    { label: ctx.organizationName, href: `/workspace/${ctx.organizationSlug}` },
    { label: "Schedules", href: `/workspace/${ctx.organizationSlug}/schedules` },
    { label: "Shift templates" },
  ];

  if (!hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_VIEW)) {
    return (
      <PageContainer>
        <PageHeader title="Shift templates" breadcrumbs={crumbs} />
        <AccessDenied />
      </PageContainer>
    );
  }

  const templates = await listShiftTemplates(getDb(), ctx);
  const canManage = hasTenantPermission(ctx, PERMISSIONS.SCHEDULES_MANAGE_TEMPLATES);

  return (
    <PageContainer>
      <PageHeader
        title="Shift templates"
        description="Reusable shift definitions. Times are local to the organization's schedule time zone."
        breadcrumbs={crumbs}
      />
      {canManage ? (
        <div className="mb-6 max-w-2xl">
          <ActionForm
            action={createTemplateAction.bind(null, ctx.organizationSlug)}
            title="New shift template"
            submitLabel="Save template"
            fields={[
              { name: "name", label: "Name", required: true },
              { name: "code", label: "Code", required: true, hint: "Short unique code, e.g. D08" },
              { name: "startTime", label: "Start (HH:MM)", required: true, placeholder: "08:00" },
              { name: "endTime", label: "End (HH:MM)", required: true, placeholder: "16:00" },
              { name: "breakMinutes", label: "Unpaid break (min)", kind: "number", defaultValue: "30" },
              { name: "paidBreakMinutes", label: "Paid break (min)", kind: "number", defaultValue: "0" },
              {
                name: "shiftType",
                label: "Type",
                kind: "select",
                required: true,
                defaultValue: "DAY",
                options: SHIFT_TYPES,
              },
              { name: "color", label: "Color", placeholder: "#84cc16" },
            ]}
          />
        </div>
      ) : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Code</TableHead>
            <TableHead>Name</TableHead>
            <TableHead>Hours</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {templates.map((t) => (
            <TableRow key={t.id}>
              <TableCell className="font-mono">{t.code}</TableCell>
              <TableCell>{t.name}</TableCell>
              <TableCell>
                {t.startTime}–{t.endTime}
              </TableCell>
              <TableCell>{t.shiftType}</TableCell>
              <TableCell>
                <StatusBadge status={t.status} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </PageContainer>
  );
}
