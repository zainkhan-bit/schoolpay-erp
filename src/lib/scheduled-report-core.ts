import { z } from "zod";

export const REPORT_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const reportScheduleSchema = z.object({
  active: z.boolean(),
  day: z.enum(REPORT_DAYS),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  reports: z.array(z.string()),
  recipientIds: z.array(z.number().int().positive()),
  legacyRecipients: z.boolean().optional(),
});
export type ReportSchedule = z.infer<typeof reportScheduleSchema>;

export function describeReportDelivery(statuses: string[]) {
  if (!statuses.length) return "No eligible recipients";
  if (statuses.some((status) => ["queued", "sending"].includes(status))) return "Queued";
  const successes = statuses.filter((status) => status === "sent").length;
  if (successes === statuses.length) return "Sent";
  if (statuses.every((status) => status === "demo")) return "Demo";
  if (statuses.every((status) => status === "skipped")) return "Skipped";
  if (successes || statuses.includes("demo")) return "Partial failure";
  return "Failed";
}
