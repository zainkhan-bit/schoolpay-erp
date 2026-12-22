import { addDays } from "./date-range";
import { isoDow } from "./cover-core";

/** Teacher assignment rules without any database access, so each one is unit tested. */

export type Kind = "class_teacher" | "section_teacher" | "full_day" | "substitute";
export const KIND_LABEL: Record<Kind, string> = { class_teacher: "Class teacher", section_teacher: "Section teacher", full_day: "Full-day coverage", substitute: "Substitute" };
export const isCoverage = (k: Kind) => k === "full_day" || k === "substitute";
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** School days of an assignment: no Sundays, no holidays, and only the chosen weekdays when it repeats. */
export function assignmentDays(from: string, to: string, weekdays: number[] | null, holidays: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const dow = isoDow(d);
    if (dow !== 7 && !holidays.has(d) && (!weekdays || weekdays.includes(dow))) out.push(d);
  }
  return out;
}

export type LessonSlot = { slot_id: number; section_id: number; section: string; subject: string; dow: number; period: number; starts_at: string; teacher_id: number | null; teacher: string | null };
export type CoverRow = { slot_id: number; section: string; period: number; on_date: string; cover_id: number; cover: string };
export type Lesson = { date: string; slot_id: number; period: number; starts_at: string; section: string; subject: string; teacher_id: number | null; teacher: string | null };
export type Clash = { date: string; period: number; section: string; existing: string };
type Input = {
  employeeId: number;
  days: string[];
  /** Lessons of the class, section or replaced teacher. */
  targets: LessonSlot[];
  /** The teacher's own weekly lessons. */
  own: LessonSlot[];
  /** Cover already arranged in these dates, for the teacher and for the target lessons. */
  covers: CoverRow[];
  /** Days the teacher is away, with the reason. */
  away: ReadonlyMap<string, string>;
};

/** Which lessons an assignment takes, and which it can't because something else is booked then. */
export function planLessons({ employeeId, days, targets, own, covers, away }: Input): { lessons: Lesson[]; clashes: Clash[] } {
  const lessons: Lesson[] = [], clashes: Clash[] = [];
  const coverOf = new Map(covers.map((c) => [`${c.on_date}:${c.slot_id}`, c]));
  const ownCovers = new Map(covers.filter((c) => c.cover_id === employeeId).map((c) => [`${c.on_date}:${c.period}`, c]));
  for (const date of days) {
    const dow = isoDow(date);
    const taken = new Map<number, string>();
    for (const s of targets.filter((t) => t.dow === dow && t.teacher_id !== employeeId).sort((a, b) => a.period - b.period || a.section.localeCompare(b.section))) {
      const clash = (existing: string) => clashes.push({ date, period: s.period, section: s.section, existing });
      const there = coverOf.get(`${date}:${s.slot_id}`);
      if (there) { if (there.cover_id !== employeeId) clash(`already covered by ${there.cover}`); continue; }
      const reason = away.get(date);
      if (reason) { clash(reason); continue; }
      // the teacher's own lesson doesn't count when someone else covers it that day
      const mine = own.find((o) => o.dow === dow && o.period === s.period && (coverOf.get(`${date}:${o.slot_id}`)?.cover_id ?? employeeId) === employeeId);
      if (mine) { clash(`teaches ${mine.section} ${mine.subject}`); continue; }
      const covering = ownCovers.get(`${date}:${s.period}`);
      if (covering) { clash(`covers ${covering.section}`); continue; }
      if (taken.has(s.period)) { clash(`would be in ${taken.get(s.period)} at the same time`); continue; }
      taken.set(s.period, s.section);
      lessons.push({ date, slot_id: s.slot_id, period: s.period, starts_at: s.starts_at, section: s.section, subject: s.subject, teacher_id: s.teacher_id, teacher: s.teacher });
    }
  }
  return { lessons, clashes };
}

export type PeriodStatus = {
  date: string; slot_id: number; period: number; starts_at: string; section_id: number; section: string; subject: string; regular_id: number | null; regular: string | null;
  /** assigned: the assignment's own teacher takes it. other: someone else does. open: nobody can be counted on. */
  status: "assigned" | "other" | "open"; who: string | null; reason: string;
};
export type Coverage = { planned: number; assigned: number; other: number; open: number };
type StatusInput = {
  teacher: { id: number; name: string };
  days: string[];
  /** Lessons of the class, section or replaced teacher, the teacher's own ones included. */
  scope: LessonSlot[];
  /** Every teacher's weekly lessons, to notice someone who is needed elsewhere. */
  week: LessonSlot[];
  covers: CoverRow[];
  /** Why someone is away, by `date:employee`. */
  away: ReadonlyMap<string, string>;
  /** Lessons staff took off the assignment, as `date:slot`. */
  skips: readonly string[];
};

/** Who takes each planned lesson of an assignment as things stand now, and why nobody does. */
export function lessonStatus({ teacher, days, scope, week, covers, away, skips }: StatusInput): PeriodStatus[] {
  const coverOf = new Map(covers.map((c) => [`${c.on_date}:${c.slot_id}`, c]));
  const lessonsAt = new Map<string, LessonSlot[]>();
  for (const s of week) if (s.teacher_id) lessonsAt.set(`${s.teacher_id}:${s.dow}:${s.period}`, [...(lessonsAt.get(`${s.teacher_id}:${s.dow}:${s.period}`) ?? []), s]);
  const coversAt = new Map(covers.map((c) => [`${c.cover_id}:${c.on_date}:${c.period}`, c]));
  /** What keeps a teacher from a lesson: leave, or a lesson of their own that nobody else covers. */
  const problem = (id: number, date: string, s: LessonSlot) => {
    const reason = away.get(`${date}:${id}`);
    if (reason) return `is ${reason}`;
    const there = lessonsAt.get(`${id}:${s.dow}:${s.period}`)?.find((o) => o.slot_id !== s.slot_id && (coverOf.get(`${date}:${o.slot_id}`)?.cover_id ?? id) === id);
    return there && `teaches ${there.section} ${there.subject}`;
  };
  const out: PeriodStatus[] = [];
  for (const date of days) {
    for (const s of scope.filter((x) => x.dow === isoDow(date)).sort((a, b) => a.period - b.period || a.section.localeCompare(b.section))) {
      const row = coverOf.get(`${date}:${s.slot_id}`);
      const now = row ? { id: row.cover_id, name: row.cover } : s.teacher_id === teacher.id ? teacher : null;
      const base = { date, slot_id: s.slot_id, period: s.period, starts_at: s.starts_at, section_id: s.section_id, section: s.section, subject: s.subject, regular_id: s.teacher_id, regular: s.teacher };
      const why = problem((now ?? teacher).id, date, s);
      if (now) out.push(why ? { ...base, status: "open", who: null, reason: `${now.name} ${why}` } : { ...base, status: now.id === teacher.id ? "assigned" : "other", who: now.name, reason: "" });
      else {
        const busy = coversAt.get(`${teacher.id}:${date}:${s.period}`);
        out.push({ ...base, status: "open", who: null, reason: skips.includes(`${date}:${s.slot_id}`) ? "Taken off this assignment by staff" : why ? `${teacher.name} ${why}` : busy ? `${teacher.name} covers ${busy.section}` : `Not booked yet. ${teacher.name} is free` });
      }
    }
  }
  return out;
}
export const countCoverage = (p: PeriodStatus[]): Coverage => ({ planned: p.length, assigned: p.filter((x) => x.status === "assigned").length, other: p.filter((x) => x.status === "other").length, open: p.filter((x) => x.status === "open").length });
export function coverageText(c: Coverage) {
  if (!c.planned) return "No lessons are scheduled on these days, so there is nothing to cover.";
  if (c.open) return `Partly covered: ${c.open} of ${c.planned} ${c.planned === 1 ? "period" : "periods"} still ${c.open === 1 ? "needs" : "need"} a teacher.`;
  return `Fully covered: ${c.planned === 1 ? "the one planned period has" : `all ${c.planned} planned periods have`} a teacher${c.other ? `, ${c.other} of them someone else` : ""}.`;
}

export const overlaps = (a: { starts_on: string; ends_on: string | null }, b: { starts_on: string; ends_on: string | null }) => (a.ends_on === null || a.ends_on >= b.starts_on) && (b.ends_on === null || b.ends_on >= a.starts_on);
export function describeDays(weekdays: number[] | null) {
  return weekdays ? weekdays.map((d) => WEEKDAYS[d - 1]).join(", ") : "";
}
