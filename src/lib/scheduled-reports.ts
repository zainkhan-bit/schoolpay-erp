import "server-only";
import type { TransactionSql } from "postgres";
import { asWorker, sql, withSchool } from "./db";
import { reportFor, type ReportDef } from "./reports";
import { REPORT_DAYS, reportScheduleSchema, type ReportSchedule } from "./scheduled-report-core";

/** Staff who may get the weekly reports, and whether an email would reach them. Everyone chosen gets them in the app. */
export async function listReportRecipients(schoolId: number, query: typeof sql | TransactionSql = sql) {
  return query<{ id: number; name: string; role: string; by_email: boolean }[]>`
    select u.id, u.name, u.role, u.id in (select email_reach(array(select id from users where school_id = ${schoolId} and status = 'active' and role::text not in ('parent','student')), 'reports')) as by_email
    from users u
    where u.school_id = ${schoolId} and u.status = 'active' and u.role::text not in ('parent','student')
      and (u.access_expires_on is null or u.access_expires_on >= current_date)
    order by u.name, u.id`;
}

export function resolveScheduledReports(keys: string[]) {
  return keys.map(reportFor).filter((report): report is ReportDef => Boolean(report?.roles.includes("school_admin")));
}

export async function getReportOccurrence(schedule: ReportSchedule, timezone: string, query: typeof sql | TransactionSql = sql) {
  const weekday = REPORT_DAYS.indexOf(schedule.day);
  const [row] = await query<{ timezone: string; due: Date; next: Date; date_from: string; date_to: string; within_window: boolean }[]>`
    with zone as (
      select coalesce((select name from pg_timezone_names where name = ${timezone}), 'Asia/Karachi') as tz
    ), local_clock as (
      select tz, now() at time zone tz as local_now from zone
    ), candidate as (
      select tz, local_now, local_now::date - ((extract(dow from local_now)::integer - ${weekday} + 7) % 7)
        + ${schedule.time}::time as at from local_clock
    ), occurrence as (
      select tz, case when at at time zone tz <= now() then at else at - interval '7 days' end as due
      from candidate
    )
    select tz as timezone, due at time zone tz as due, (due + interval '7 days') at time zone tz as next,
      (due::date - 7)::text as date_from, (due::date - 1)::text as date_to,
      (due at time zone tz) >= now() - interval '24 hours' as within_window from occurrence`;
  return row;
}

export async function queueScheduledReports() {
  const schools = await asWorker(() => sql<{ school_id: number }[]>`
    select s.school_id from school_settings s join schools sc on sc.id = s.school_id
    where s.key = 'scheduled_report' and s.value->>'active' = 'true' and sc.status <> 'suspended'`);
  let count = 0;
  for (const { school_id: schoolId } of schools) {
    const queued = await withSchool(schoolId, () => sql.begin(async (tx) => {
      const [row] = await tx<{ value: unknown; updated_at: Date; timezone: string; email_enabled: boolean }[]>`
        select s.value, s.updated_at, coalesce(loc.value->>'timezone', 'Asia/Karachi') as timezone,
          coalesce(alerts.value->>'email', 'true') = 'true' as email_enabled
        from school_settings s
        left join school_settings loc on loc.school_id = s.school_id and loc.key = 'localization'
        left join school_settings alerts on alerts.school_id = s.school_id and alerts.key = 'notifications'
        where s.school_id = ${schoolId} and s.key = 'scheduled_report' for update of s`;
      const parsed = reportScheduleSchema.safeParse(row?.value);
      if (!row || !parsed.success || !parsed.data.active || !row.email_enabled) return 0;
      const schedule = parsed.data;
      const reports = resolveScheduledReports(schedule.reports);
      if (!reports.length || reports.length !== schedule.reports.length) return 0;
      const occurrence = await getReportOccurrence(schedule, row.timezone, tx);
      if (!occurrence.within_window || occurrence.due < row.updated_at) return 0;
      const recipients = (await listReportRecipients(schoolId, tx)).filter((recipient) =>
        schedule.recipientIds.includes(recipient.id) && reports.every((report) => report.roles.includes(recipient.role)));
      const [run] = await tx<{ id: number }[]>`
        insert into scheduled_report_runs (school_id, scheduled_for, date_from, date_to, report_keys)
        values (${schoolId}, ${occurrence.due}, ${occurrence.date_from}, ${occurrence.date_to}, array(select jsonb_array_elements_text(${sql.json(schedule.reports)}::jsonb)))
        on conflict (school_id, scheduled_for) do nothing returning id`;
      if (!run) return 0;
      if (!recipients.length) return 0;
      const link = `/reports/scheduled/${run.id}`, title = "Your weekly School Pay reports", ids = recipients.map((recipient) => recipient.id);
      await tx`insert into notifications ${tx(ids.map((id) => ({ user_id: id, title, body: `Reports for ${occurrence.date_from} to ${occurrence.date_to} are ready.`, link, category: "reports" })))}`;
      await tx`select queue_emails(${ids}::int[], 'reports', ${title}, ${link}, null, ${run.id})`;
      return recipients.length;
    }));
    count += queued;
  }
  return count;
}
