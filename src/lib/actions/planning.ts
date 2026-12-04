"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { BOUNDS, getTimetableConfig, periodTimes, WEIGHT } from "@/lib/queries/planning";
import { saveSetting } from "@/lib/settings";

const admin = () => requireSchoolUser(["school_admin"]);

// ── Timetable configuration wizard ─────────────────────────────────────
export async function saveTimetableConfig(form: FormData) {
  const user = await admin();
  const d = z.object({
    days: z.coerce.number().int().min(5).max(6),
    periods: z.coerce.number().int().min(5).max(9),
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    length: z.coerce.number().int().min(30).max(60),
    break_after: z.coerce.number().int().min(1).max(8),
    break_minutes: z.coerce.number().int().min(10).max(45),
    max_per_day: z.coerce.number().int().min(3).max(9),
    step: z.enum(["1", "2", "3"]),
  }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/admin/timetable/wizard?step=${form.get("step") ?? 1}&error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  if (d.data.break_after >= d.data.periods) redirect(`/admin/timetable/wizard?step=2&error=break_after`);
  const { step, ...cfg } = d.data;
  await saveSetting(user.schoolId, "timetable", { days: cfg.days, periods: cfg.periods, start: cfg.start, length: cfg.length, breakAfter: cfg.break_after, breakMinutes: cfg.break_minutes, maxPerDay: cfg.max_per_day });
  await audit(user, "timetable.config_saved", "school_settings", "timetable", cfg);
  redirect(`/admin/timetable/wizard?step=${Number(step) + 1}&saved=1`);
}

/** Greedy generator: places each subject's weekly periods for one section, avoiding teacher and room clashes with other sections and spreading each subject across the week. */
export async function generateSectionTimetable(form: FormData) {
  const user = await admin();
  const sectionId = Number(form.get("section"));
  const back = `/admin/timetable/wizard?step=4&section=${sectionId}`;
  const [se] = await sql<{ id: number; room: string }[]>`select se.id, se.room from sections se join classes c on c.id = se.class_id where se.id = ${sectionId} and c.school_id = ${user.schoolId}`;
  if (!se) redirect("/admin/timetable/wizard?step=4&error=section");
  const cfg = await getTimetableConfig(user.schoolId);
  const times = periodTimes(cfg);
  const lessons = await sql<{ subject_id: number; teacher_id: number | null; periods: number; difficulty: string }[]>`
    select ss.subject_id, ss.teacher_id, ss.periods_per_week as periods, su.difficulty from section_subjects ss join subjects su on su.id = ss.subject_id
    where ss.section_id = ${sectionId} order by array_position(array['heavy','medium','light'], su.difficulty), ss.periods_per_week desc`;
  const total = lessons.reduce((a, l) => a + l.periods, 0);
  if (total > cfg.days * cfg.periods) redirect(`${back}&error=too_many&n=${total}`);
  const busy = await sql<{ teacher_id: number | null; room: string; day: number; period: number }[]>`
    select ts.teacher_id, ts.room, ts.day_of_week as day, ts.period from timetable_slots ts join sections s2 on s2.id = ts.section_id join classes c on c.id = s2.class_id
    where c.school_id = ${user.schoolId} and ts.section_id <> ${sectionId}`;
  const teacherBusy = new Set(busy.filter((b) => b.teacher_id).map((b) => `${b.teacher_id}:${b.day}:${b.period}`));
  const roomBusy = new Set(busy.filter((b) => b.room).map((b) => `${b.room}:${b.day}:${b.period}`));
  const teacherDay = new Map<string, number>();
  for (const b of busy) if (b.teacher_id) teacherDay.set(`${b.teacher_id}:${b.day}`, (teacherDay.get(`${b.teacher_id}:${b.day}`) ?? 0) + 1);

  const grid = new Map<string, { subject_id: number; teacher_id: number | null }>();
  let unplaced = 0;
  for (const l of lessons) {
    for (let n = 0; n < l.periods; n++) {
      // try days in order of how few periods of this subject they already hold; heavy subjects prefer early periods
      const perDay = (day: number) => [...grid.entries()].filter(([k, v]) => k.startsWith(`${day}:`) && v.subject_id === l.subject_id).length;
      const days = Array.from({ length: cfg.days }, (_, i) => i + 1).sort((a, b) => perDay(a) - perDay(b) || a - b);
      const periods = Array.from({ length: cfg.periods }, (_, i) => i + 1);
      if (l.difficulty === "light") periods.reverse();
      let placed = false;
      for (const day of days) {
        if (perDay(day) >= 2) continue;
        if (l.teacher_id && (teacherDay.get(`${l.teacher_id}:${day}`) ?? 0) >= cfg.maxPerDay) continue;
        for (const p of periods) {
          const key = `${day}:${p}`;
          if (grid.has(key)) continue;
          if (l.teacher_id && teacherBusy.has(`${l.teacher_id}:${day}:${p}`)) continue;
          if (se.room && roomBusy.has(`${se.room}:${day}:${p}`)) continue;
          grid.set(key, { subject_id: l.subject_id, teacher_id: l.teacher_id });
          if (l.teacher_id) teacherDay.set(`${l.teacher_id}:${day}`, (teacherDay.get(`${l.teacher_id}:${day}`) ?? 0) + 1);
          placed = true;
          break;
        }
        if (placed) break;
      }
      if (!placed) unplaced++;
    }
  }
  await sql.begin(async (tx) => {
    await tx`delete from timetable_slots where section_id = ${sectionId}`;
    for (let day = 1; day <= cfg.days; day++) {
      for (let p = 1; p <= cfg.periods; p++) {
        const cell = grid.get(`${day}:${p}`);
        const [s, e] = times[p - 1];
        await tx`insert into timetable_slots (section_id, day_of_week, period, starts_at, ends_at, subject_id, teacher_id, room)
          values (${sectionId}, ${day}, ${p}, ${s}, ${e}, ${cell?.subject_id ?? null}, ${cell?.teacher_id ?? null}, ${se.room})`;
      }
    }
  });
  await audit(user, "timetable.generated", "section", sectionId, { lessons: total, unplaced }, "warning");
  revalidatePath("/admin/timetable");
  redirect(`${back}&generated=1&unplaced=${unplaced}`);
}

// ── Difficulty-based allocation ────────────────────────────────────────
export async function saveAllocation(sectionId: number, form: FormData) {
  const user = await admin();
  const back = `/admin/timetable/allocation?section=${sectionId}`;
  const [se] = await sql`select 1 from sections se join classes c on c.id = se.class_id where se.id = ${sectionId} and c.school_id = ${user.schoolId}`;
  if (!se) redirect("/admin/timetable/allocation?error=section");
  const cfg = await getTimetableConfig(user.schoolId);
  const rows = await sql<{ subject_id: number; difficulty: keyof typeof BOUNDS }[]>`select ss.subject_id, su.difficulty from section_subjects ss join subjects su on su.id = ss.subject_id where ss.section_id = ${sectionId}`;
  const mode = form.get("mode");
  let plan: Record<number, number>;
  if (mode === "auto") {
    // start at each subject's minimum, then hand out the remaining weekly slots by difficulty weight
    const slots = cfg.days * cfg.periods;
    plan = Object.fromEntries(rows.map((r) => [r.subject_id, BOUNDS[r.difficulty][0]]));
    let left = slots - Object.values(plan).reduce((a, b) => a + b, 0);
    const order = [...rows].sort((a, b) => WEIGHT[b.difficulty] - WEIGHT[a.difficulty]);
    while (left > 0) {
      let gave = false;
      for (const r of order) {
        for (let w = 0; w < WEIGHT[r.difficulty] && left > 0; w++) {
          if (plan[r.subject_id] < BOUNDS[r.difficulty][1]) { plan[r.subject_id]++; left--; gave = true; }
        }
      }
      if (!gave) break;
    }
  } else {
    plan = {};
    for (const r of rows) {
      const n = Number(form.get(`p_${r.subject_id}`));
      const [min, max] = BOUNDS[r.difficulty];
      if (!Number.isInteger(n) || n < min || n > max) redirect(`${back}&error=bounds&subject=${r.subject_id}`);
      plan[r.subject_id] = n;
    }
    const total = Object.values(plan).reduce((a, b) => a + b, 0);
    if (total > cfg.days * cfg.periods) redirect(`${back}&error=total&n=${total}`);
  }
  for (const [subjectId, n] of Object.entries(plan)) await sql`update section_subjects set periods_per_week = ${n} where section_id = ${sectionId} and subject_id = ${Number(subjectId)}`;
  await audit(user, "timetable.allocation_saved", "section", sectionId, { mode: mode === "auto" ? "auto" : "manual" });
  redirect(`${back}&saved=1`);
}

// ── Exam date sheet ────────────────────────────────────────────────────
export async function generateDateSheet(form: FormData) {
  const user = await admin();
  const d = z.object({
    exam_id: z.coerce.number().int().positive(),
    starts_on: z.iso.date(),
    ends_on: z.iso.date(),
    starts_at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    duration: z.coerce.number().int().min(30).max(240),
    gap: z.coerce.number().int().min(0).max(3),
    saturday: z.string().optional(),
  }).safeParse(Object.fromEntries(form));
  const examId = Number(form.get("exam_id")) || 0;
  const back = `/admin/exams/date-sheet?exam=${examId}`;
  if (!d.success) redirect(`${back}&error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  if (d.data.ends_on < d.data.starts_on) redirect(`${back}&error=ends_on`);
  const [exam] = await sql<{ id: number; status: string }[]>`select id, status from exams where id = ${d.data.exam_id} and school_id = ${user.schoolId}`;
  if (!exam) redirect("/admin/exams/date-sheet?error=exam_id");
  if (exam.status === "published") redirect(`${back}&error=published`);
  const classIds = form.getAll("classes").map(Number).filter(Boolean);
  if (!classIds.length) redirect(`${back}&error=classes`);
  // exam days: skip Sundays (and Saturdays unless allowed), then keep `gap` rest days between papers
  const days: string[] = [];
  for (let t = new Date(`${d.data.starts_on}T00:00:00Z`); t <= new Date(`${d.data.ends_on}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + 1)) {
    const wd = t.getUTCDay();
    if (wd === 0 || (wd === 6 && !d.data.saturday)) continue;
    days.push(t.toISOString().slice(0, 10));
  }
  const usable = days.filter((_, i) => i % (d.data.gap + 1) === 0);
  const subjects = await sql<{ class_id: number; subject_id: number }[]>`
    select distinct se.class_id, ss.subject_id from section_subjects ss join sections se on se.id = ss.section_id join classes c on c.id = se.class_id
    where c.school_id = ${user.schoolId} and se.class_id in ${sql(classIds)} order by se.class_id, ss.subject_id`;
  const byClass = new Map<number, number[]>();
  for (const s of subjects) byClass.set(s.class_id, [...(byClass.get(s.class_id) ?? []), s.subject_id]);
  const most = Math.max(0, ...[...byClass.values()].map((v) => v.length));
  if (most > usable.length) redirect(`${back}&error=too_short&need=${most}&have=${usable.length}`);
  await sql.begin(async (tx) => {
    await tx`delete from exam_schedule where exam_id = ${exam.id} and class_id in ${sql(classIds)}`;
    for (const [classId, subs] of byClass) {
      // same subject lands on the same day across classes where possible, so invigilation is simpler
      for (const [i, subjectId] of subs.entries()) {
        await tx`insert into exam_schedule (exam_id, class_id, subject_id, on_date, starts_at, duration_min, room)
          values (${exam.id}, ${classId}, ${subjectId}, ${usable[i]}, ${d.data.starts_at}, ${d.data.duration}, 'Exam Hall')`;
      }
    }
    await tx`update exams set starts_on = (select min(on_date) from exam_schedule where exam_id = ${exam.id}), ends_on = (select max(on_date) from exam_schedule where exam_id = ${exam.id}) where id = ${exam.id}`;
  });
  await audit(user, "exam.date_sheet_generated", "exam", exam.id, { classes: classIds.length, days: usable.length });
  redirect(`${back}&generated=1`);
}

export async function updateDateSheetRow(id: number, form: FormData) {
  const user = await admin();
  const d = z.object({ on_date: z.iso.date(), starts_at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), room: z.string().trim().max(40) }).safeParse(Object.fromEntries(form));
  const [row] = await sql<{ exam_id: number }[]>`select es.exam_id from exam_schedule es join exams e on e.id = es.exam_id where es.id = ${id} and e.school_id = ${user.schoolId}`;
  if (!row) redirect("/admin/exams/date-sheet?error=missing");
  if (!d.success) redirect(`/admin/exams/date-sheet?exam=${row.exam_id}&error=row`);
  await sql`update exam_schedule set on_date = ${d.data.on_date}, starts_at = ${d.data.starts_at}, room = ${d.data.room} where id = ${id}`;
  await audit(user, "exam.date_sheet_edited", "exam_schedule", id);
  redirect(`/admin/exams/date-sheet?exam=${row.exam_id}&saved=1`);
}

export async function publishDateSheet(examId: number) {
  const user = await admin();
  const [clash] = await sql<{ n: number }[]>`select count(*)::int as n from (select class_id, on_date from exam_schedule where exam_id = ${examId} group by class_id, on_date having count(*) > 1) x`;
  if (clash.n) redirect(`/admin/exams/date-sheet?exam=${examId}&error=clash`);
  const [e] = await sql<{ name: string }[]>`select name from exams where id = ${examId} and school_id = ${user.schoolId}`;
  if (!e) redirect("/admin/exams/date-sheet?error=missing");
  const rows = await sql`insert into notifications (user_id, title, body, link)
    select distinct u.id, ${`Date sheet: ${e.name}`}, 'The exam date sheet has been published.', case when u.role = 'parent' then '/parent/results' else '/student/results' end
    from exam_schedule es join sections se on se.class_id = es.class_id join students s on s.section_id = se.id and s.status = 'active'
    left join guardians g on g.id = s.guardian_id
    join users u on u.id = s.user_id or u.id = g.user_id
    where es.exam_id = ${examId} returning id`;
  await audit(user, "exam.date_sheet_published", "exam", examId, { notified: rows.length });
  redirect(`/admin/exams/date-sheet?exam=${examId}&published=${rows.length}`);
}
