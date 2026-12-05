import "server-only";
import { sql } from "@/lib/db";
import type { Audience } from "@/lib/calendar-core";

export type CalEvent = {
  id: number; title: string; kind: string; audience: string; description: string; owner: string;
  from_date: string; to_date: string; all_day: boolean; start_time: string; end_time: string;
};

const cols = () => sql`id, title, kind, audience, description, owner, all_day,
  (starts_at at time zone 'Asia/Karachi')::date::text as from_date,
  (coalesce(ends_at, starts_at) at time zone 'Asia/Karachi')::date::text as to_date,
  to_char(starts_at at time zone 'Asia/Karachi', 'HH24:MI') as start_time,
  to_char(coalesce(ends_at, starts_at) at time zone 'Asia/Karachi', 'HH24:MI') as end_time`;

/** Events that overlap [from, to] (inclusive dates) and that these audiences may see. */
export function eventsBetween(schoolId: number, from: string, to: string, audiences: Audience[]) {
  return sql<CalEvent[]>`select ${cols()} from calendar_events
    where school_id = ${schoolId} and kind <> 'cover' and audience in ${sql(audiences)}
      and (starts_at at time zone 'Asia/Karachi')::date <= ${to}::date
      and (coalesce(ends_at, starts_at) at time zone 'Asia/Karachi')::date >= ${from}::date
    order by starts_at, id`;
}

export function upcomingEvents(schoolId: number, from: string, audiences: Audience[], limit = 8) {
  return sql<CalEvent[]>`select ${cols()} from calendar_events
    where school_id = ${schoolId} and kind <> 'cover' and audience in ${sql(audiences)}
      and (coalesce(ends_at, starts_at) at time zone 'Asia/Karachi')::date >= ${from}::date
    order by starts_at, id limit ${limit}`;
}

export async function getEvent(schoolId: number, id: number) {
  const [e] = await sql<CalEvent[]>`select ${cols()} from calendar_events where school_id = ${schoolId} and id = ${id}`;
  return e ?? null;
}

export async function currentAcademicYear(schoolId: number) {
  const [y] = await sql<{ name: string; starts_on: string; ends_on: string }[]>`
    select name, starts_on::text, ends_on::text from academic_years where school_id = ${schoolId} order by is_current desc, starts_on desc limit 1`;
  return y ?? null;
}
