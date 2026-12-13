import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { appConfig } from "@/config/app";
import { getDb } from "@/lib/db";
import { getTenantContext } from "@/lib/tenancy/server";
import { listMySchedule } from "@/modules/scheduling/service";

export const metadata: Metadata = { title: `My schedule · ${appConfig.name}` };

function formatTime(date: Date) {
  return date.toLocaleString("en", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
}

export default async function MySchedulePage({ params }: PageProps<"/workspace/[orgSlug]/my-schedule">) {
  const { orgSlug } = await params;
  const ctx = await getTenantContext(orgSlug);
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const mine = await listMySchedule(getDb(), ctx, year, month);
  const crumbs = [
    { label: ctx.organizationName, href: `/workspace/${ctx.organizationSlug}` },
    { label: "My schedule" },
  ];

  return (
    <PageContainer>
      <PageHeader
        title="My schedule"
        description={`${year}-${String(month).padStart(2, "0")} · only published schedules appear here.`}
        breadcrumbs={crumbs}
      />
      <p className="mb-4 text-sm text-muted-foreground">
        {mine.shifts.length} shift{mine.shifts.length === 1 ? "" : "s"} ·{" "}
        {(mine.totalPaidMinutes / 60).toFixed(1)} paid hours · {mine.daysOff.length} days off
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Starts</TableHead>
            <TableHead>Ends</TableHead>
            <TableHead>Shift</TableHead>
            <TableHead>Department</TableHead>
            <TableHead>Paid</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {mine.shifts.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5} className="text-muted-foreground">
                No published shifts this month.
              </TableCell>
            </TableRow>
          ) : (
            mine.shifts.map((s) => (
              <TableRow key={`${s.workDate}-${s.startsAt.toISOString()}`}>
                <TableCell>{formatTime(s.startsAt)}</TableCell>
                <TableCell>{formatTime(s.endsAt)}</TableCell>
                <TableCell>{s.shiftName}</TableCell>
                <TableCell>{s.department}</TableCell>
                <TableCell>{(s.paidMinutes / 60).toFixed(1)} h</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </PageContainer>
  );
}
