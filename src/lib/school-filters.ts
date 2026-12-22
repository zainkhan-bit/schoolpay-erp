import "server-only";
import type { PendingQuery, Row } from "postgres";
import { intersect, resolveRange, type DateRange, type RangeKey } from "./date-range";
import { sql } from "./db";
import { getSetting } from "./settings";

export type SearchParams = Record<string, string | string[] | undefined>;
export type Fragment = PendingQuery<Row[]>;

/** First value of a query parameter, trimmed; empty strings count as absent. */
export const param = (sp: SearchParams, key: string) => {
  const v = sp[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
};
/** A positive record id, or undefined for anything else (so a mangled link can't reach the database). */
export const idParam = (sp: SearchParams, key: string) => {
  const v = param(sp, key);
  return v && /^\d{1,9}$/.test(v) && Number(v) > 0 ? Number(v) : undefined;
};
export const oneOf = <T extends string>(sp: SearchParams, key: string, values: readonly T[]) => values.find((v) => v === param(sp, key));
export const pageParam = (sp: SearchParams) => idParam(sp, "page") ?? 1;

/** Today in the school's configured time zone, with the zone itself for timestamp comparisons. */
export async function schoolClock(schoolId: number, now = new Date()) {
  const { timezone } = await getSetting(schoolId, "localization");
  const day = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  try {
    return { timezone, today: day(timezone) };
  } catch {
    return { timezone: "Asia/Karachi", today: day("Asia/Karachi") };
  }
}

export type AcademicYear = { id: number; name: string; starts_on: string; ends_on: string; is_current: boolean };
export const listAcademicYears = (schoolId: number) => sql<AcademicYear[]>`
  select id, name, starts_on::text, ends_on::text, is_current from academic_years where school_id = ${schoolId} order by starts_on desc`;

export type RangeFilter = {
  range: DateRange; year?: AcademicYear; years: AcademicYear[]; today: string; timezone: string;
  /** Range and academic year combined: both ends inclusive, null = no limit. */
  from: string | null; to: string | null;
  /** True when nothing can match: an invalid custom range, or a range outside the chosen year. */
  none: boolean; error?: string;
};

/** Reads ?range, ?from, ?to and ?year for a school, in the school's time zone. */
export async function readRange(schoolId: number, sp: SearchParams, fallback: RangeKey = "all"): Promise<RangeFilter> {
  const [clock, years] = await Promise.all([schoolClock(schoolId), listAcademicYears(schoolId)]);
  const range = resolveRange(sp, clock.today, fallback);
  const year = years.find((y) => y.id === idParam(sp, "year"));
  const both = intersect(range, year ? { from: year.starts_on, to: year.ends_on } : null);
  const outside = !range.error && both.empty;
  return {
    range, year, years, ...clock, from: both.from, to: both.to, none: Boolean(range.error) || both.empty,
    error: range.error ?? (outside ? `${range.label} is outside the academic year ${year!.name}. Choose All time or another range.` : undefined),
  };
}

type Limits = Pick<RangeFilter, "from" | "to" | "none" | "timezone">;

/** `and` condition for a date column. */
export const dateIn = (col: Fragment, f: Limits) => f.none ? sql`and false`
  : sql`${f.from ? sql`and ${col} >= ${f.from}::date` : sql``} ${f.to ? sql`and ${col} <= ${f.to}::date` : sql``}`;

/** Start of a school day as a timestamp. Pass `plus` = 1 for the end of that day. */
export const dayStart = (day: string, timezone: string, plus = 0) => sql`((${day}::date + ${plus}::int)::timestamp at time zone ${timezone})`;

/** `and` condition for a timestamp column: whole days in the school's time zone, including all of the last day. */
export const timeIn = (col: Fragment, f: Limits) => f.none ? sql`and false`
  : sql`${f.from ? sql`and ${col} >= ${dayStart(f.from, f.timezone)}` : sql``} ${f.to ? sql`and ${col} < ${dayStart(f.to, f.timezone, 1)}` : sql``}`;

/**
 * Section a student was in on a date, from the dated sections of their enrollments. Dates before the first tracked enrollment use that
 * first one; students without any use their current section.
 */
export const sectionOn = (student: Fragment, on: Fragment, current: Fragment) => sql`coalesce((
  select en.section_id from enrollment_sections en where en.student_id = ${student}
  order by (en.starts_on <= ${on}) desc, case when en.starts_on <= ${on} then en.starts_on end desc nulls last, en.starts_on limit 1), ${current})`;

/** Condition: active student `s` belonged to the section on that date. For today this is the live class list. */
export const onRollOn = (sectionId: number, on: string) => sql`(s.status = 'active'
  and (s.section_id = ${sectionId} or s.id in (select x.student_id from enrollment_sections x where x.section_id = ${sectionId}))
  and ${sectionOn(sql`s.id`, sql`${on}::date`, sql`s.section_id`)} = ${sectionId})`;
