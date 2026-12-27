import type { Prisma } from "@/generated/prisma/client";

/** "12,345.60 USD". Works on the decimal string, so large amounts keep every digit. */
export function formatMoney(amount: Prisma.Decimal, currency: string | null): string {
  const [whole, fraction] = amount.toFixed(2).split(".") as [string, string];
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ",");
  return `${grouped}.${fraction}${currency ? ` ${currency}` : ""}`;
}

export function formatPeriod(year: number, month: number): string {
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleString("en", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export const formatMinutes = (minutes: number): string =>
  `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
