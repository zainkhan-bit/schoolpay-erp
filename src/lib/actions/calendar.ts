"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "../auth";
import { AUDIENCES, EDITABLE_KINDS, KINDS, rolesFor, standardDates, type Audience } from "../calendar-core";
import { refreshCoverage } from "../assignments";
import { sql } from "../db";
import { currentAcademicYear } from "../queries/calendar";

const admin = () => requireSchoolUser(["school_admin"]);
const time = z.union([z.literal(""), z.string().regex(/^\d{2}:\d{2}$/)]).default("");

const schema = z.object({
  id: z.coerce.number().int().nonnegative().default(0),
  title: z.string().trim().min(3).max(120),
  kind: z.enum(EDITABLE_KINDS),
  from_date: z.iso.date(),
  to_date: z.union([z.literal(""), z.iso.date()]).default(""),
  start_time: time,
  end_time: time,
  audience: z.enum(Object.keys(AUDIENCES) as [Audience, ...Audience[]]),
  description: z.string().trim().max(2000).default(""),
  notify: z.string().optional(),
});

function done(month: string, q: string) {
  revalidatePath("/calendar");
  revalidatePath("/admin");
  redirect(`/calendar?m=${month}&${q}`);
}

async function notify(schoolId: number, audience: Audience, title: string, body: string, link: string) {
  const rows = await sql`insert into notifications (user_id, title, body, link)
    select id, ${title}, ${body}, ${link} from users
    where school_id = ${schoolId} and status = 'active' and role::text in ${sql(rolesFor(audience))} returning id`;
  return rows.length;
}

const nice = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export async function saveEvent(form: FormData) {
  const user = await admin();
  const d = schema.safeParse(Object.fromEntries(form));
  const id = Number(form.get("id")) || 0;
  if (!d.success) redirect(`/calendar?${id ? `edit=${id}&` : "new=1&"}error=invalid`);
  const v = d.data;
  const to = v.to_date && v.to_date >= v.from_date ? v.to_date : v.from_date;
  const allDay = !v.start_time;
  const starts = `${v.from_date}T${v.start_time || "00:00"}:00+05:00`;
  const ends = `${to}T${allDay ? "23:59" : v.end_time && (to > v.from_date || v.end_time > v.start_time) ? v.end_time : v.start_time}:00+05:00`;
  let eventId = v.id;
  if (eventId) {
    const r = await sql`update calendar_events set title = ${v.title}, kind = ${v.kind}, starts_at = ${starts}, ends_at = ${ends}, all_day = ${allDay},
      audience = ${v.audience}, description = ${v.description} where id = ${eventId} and school_id = ${user.schoolId}`;
    if (!r.count) redirect("/calendar?error=missing");
  } else {
    [{ id: eventId }] = await sql<{ id: number }[]>`insert into calendar_events (school_id, title, owner, starts_at, ends_at, all_day, kind, audience, description, created_by)
      values (${user.schoolId}, ${v.title}, ${user.name}, ${starts}, ${ends}, ${allDay}, ${v.kind}, ${v.audience}, ${v.description}, ${user.id}) returning id`;
  }
  let sent = 0;
  if (v.notify) {
    const when = to === v.from_date ? nice(v.from_date) : `${nice(v.from_date)} to ${nice(to)}`;
    sent = await notify(user.schoolId, v.audience, `${KINDS[v.kind].label}: ${v.title}`, `${when}${v.start_time ? ` at ${v.start_time}` : ""}.${v.description ? ` ${v.description.slice(0, 120)}` : ""}`, `/calendar?m=${v.from_date.slice(0, 7)}`);
  }
  await refreshCoverage(user.schoolId);
  await audit(user, v.id ? "calendar.updated" : "calendar.created", "calendar_event", eventId, { kind: v.kind, audience: v.audience, notified: sent });
  done(v.from_date.slice(0, 7), `saved=1&sent=${sent}`);
}

export async function deleteEvent(id: number) {
  const user = await admin();
  const [e] = await sql<{ m: string }[]>`delete from calendar_events where id = ${id} and school_id = ${user.schoolId}
    returning to_char(starts_at at time zone 'Asia/Karachi', 'YYYY-MM') as m`;
  if (e) await refreshCoverage(user.schoolId);
  if (e) await audit(user, "calendar.deleted", "calendar_event", id, {}, "warning");
  done(e?.m ?? "", "deleted=1");
}

/** Add term start/end and fixed national holidays for the current academic year, skipping ones already there. */
export async function addStandardDates() {
  const user = await admin();
  const y = await currentAcademicYear(user.schoolId);
  const year = new Date().getFullYear();
  const dates = standardDates(y?.starts_on ?? `${year}-01-01`, y?.ends_on ?? `${year}-12-31`, y?.name ?? String(year));
  let added = 0;
  for (const s of dates) {
    const r = await sql`insert into calendar_events (school_id, title, owner, starts_at, ends_at, all_day, kind, audience, created_by)
      select ${user.schoolId}, ${s.title}, ${user.name}, ${`${s.day}T00:00:00+05:00`}, ${`${s.day}T23:59:00+05:00`}, true, ${s.kind}, 'all', ${user.id}
      where not exists (select 1 from calendar_events where school_id = ${user.schoolId} and title = ${s.title}
        and (starts_at at time zone 'Asia/Karachi')::date = ${s.day}::date)`;
    added += r.count;
  }
  if (added) await refreshCoverage(user.schoolId);
  await audit(user, "calendar.standard_dates", "school", user.schoolId, { added });
  done(new Date().toISOString().slice(0, 7), `standard=${added}`);
}
