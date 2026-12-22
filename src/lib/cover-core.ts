/** Pure substitute-teacher logic, shared by the cover planner and covered by unit tests. */

export type CoverPeriod = { slotId: number; period: number; subjectId: number | null; absentTeacherId: number | null; coverTeacherId: number | null };
export type CoverTeacher = {
  id: number;
  name: string;
  /** Subjects this teacher normally teaches. */
  subjects: number[];
  /** Periods this teacher already teaches or covers on the day. */
  busy: number[];
  /** Cover lessons already given this week, to share the load fairly. */
  coversThisWeek: number;
};
export type Suggestion = { id: number; name: string; sameSubject: boolean; periodsToday: number; coversThisWeek: number; /** the lesson's own teacher, who is in school */ regular?: boolean };

/** Free teachers for one period, best first: same subject, then fewest covers this week, then lightest day. */
export function suggestFor(period: CoverPeriod, teachers: CoverTeacher[], absent: Set<number>): Suggestion[] {
  return teachers
    .filter((t) => t.id !== period.absentTeacherId && !absent.has(t.id) && !t.busy.includes(period.period))
    .map((t) => ({ id: t.id, name: t.name, sameSubject: period.subjectId != null && t.subjects.includes(period.subjectId), periodsToday: t.busy.length, coversThisWeek: t.coversThisWeek }))
    .sort((a, b) => Number(b.sameSubject) - Number(a.sameSubject) || a.coversThisWeek - b.coversThisWeek || a.periodsToday - b.periodsToday || a.name.localeCompare(b.name));
}

/** Fill every uncovered period in order, updating each teacher's load as covers are handed out. */
export function autoAssign(periods: CoverPeriod[], teachers: CoverTeacher[], absent: Set<number>): { slotId: number; teacherId: number }[] {
  const pool = teachers.map((t) => ({ ...t, busy: [...t.busy] }));
  const out: { slotId: number; teacherId: number }[] = [];
  for (const p of [...periods].sort((a, b) => a.period - b.period)) {
    if (p.coverTeacherId) continue;
    const best = suggestFor(p, pool, absent)[0];
    if (!best) continue;
    out.push({ slotId: p.slotId, teacherId: best.id });
    const t = pool.find((x) => x.id === best.id)!;
    t.busy.push(p.period);
    t.coversThisWeek += 1;
  }
  return out;
}

/** Monday and Sunday (ISO dates) of the week holding `day`. */
export function weekBounds(day: string): [string, string] {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  const mon = new Date(d.getTime() - dow * 86400000);
  const sun = new Date(mon.getTime() + 6 * 86400000);
  return [mon.toISOString().slice(0, 10), sun.toISOString().slice(0, 10)];
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export const isoDow = (day: string) => ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** Monday of the week in a link, or `fallback` when the link has none or a broken one. */
export const weekParam = (v: unknown, fallback: string) => typeof v === "string" && /^20\d{2}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? weekBounds(v)[0] : fallback;
