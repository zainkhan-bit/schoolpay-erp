/** Pure timetable and date-sheet logic, shared by the server actions and covered by unit tests. */

export type TimetableConfig = { days: number; periods: number; start: string; length: number; breakAfter: number; breakMinutes: number; maxPerDay: number };
export type Difficulty = "heavy" | "medium" | "light";

export const DEFAULT_TIMETABLE: TimetableConfig = { days: 6, periods: 7, start: "08:00", length: 40, breakAfter: 3, breakMinutes: 20, maxPerDay: 6 };
/** Weekly period bounds and weights by subject difficulty. */
export const BOUNDS: Record<Difficulty, readonly [number, number]> = { heavy: [5, 8], medium: [4, 6], light: [1, 3] };
export const WEIGHT: Record<Difficulty, number> = { heavy: 3, medium: 2, light: 1 };

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Start/end of every period, with the break inserted after `breakAfter`. */
export function periodTimes(cfg: TimetableConfig): [string, string][] {
  const out: [string, string][] = [];
  let t = toMin(cfg.start);
  for (let p = 1; p <= cfg.periods; p++) {
    out.push([toTime(t), toTime(t + cfg.length)]);
    t += cfg.length + (p === cfg.breakAfter ? cfg.breakMinutes : 0);
  }
  return out;
}

/** Every subject starts at its minimum; the remaining weekly slots go out by difficulty weight until each subject hits its maximum or the week is full. */
export function autoAllocate(subjects: { id: number; difficulty: Difficulty }[], slots: number): Record<number, number> {
  const plan: Record<number, number> = Object.fromEntries(subjects.map((s) => [s.id, BOUNDS[s.difficulty][0]]));
  let left = slots - Object.values(plan).reduce((a, b) => a + b, 0);
  const order = [...subjects].sort((a, b) => WEIGHT[b.difficulty] - WEIGHT[a.difficulty]);
  while (left > 0) {
    let gave = false;
    for (const s of order) {
      for (let w = 0; w < WEIGHT[s.difficulty] && left > 0; w++) {
        if (plan[s.id] < BOUNDS[s.difficulty][1]) { plan[s.id]++; left--; gave = true; }
      }
    }
    if (!gave) break;
  }
  return plan;
}

export type Lesson = { subject_id: number; teacher_id: number | null; periods: number; difficulty: string };
export type Busy = { teacher_id: number | null; room: string; day: number; period: number };
export type Cell = { subject_id: number; teacher_id: number | null };

/**
 * Greedy placement of one section's weekly lessons. Avoids teacher and room clashes with `busy` (other sections),
 * keeps a subject to at most two periods a day, respects the teacher's daily limit, and spreads subjects across the week.
 * Heavy subjects are placed first and prefer early periods; light subjects prefer late periods.
 */
export function placeLessons(lessons: Lesson[], busy: Busy[], room: string, cfg: Pick<TimetableConfig, "days" | "periods" | "maxPerDay">) {
  const order = ["heavy", "medium", "light"];
  const sorted = [...lessons].sort((a, b) => order.indexOf(a.difficulty) - order.indexOf(b.difficulty) || b.periods - a.periods);
  const teacherBusy = new Set(busy.filter((b) => b.teacher_id).map((b) => `${b.teacher_id}:${b.day}:${b.period}`));
  const roomBusy = new Set(busy.filter((b) => b.room).map((b) => `${b.room}:${b.day}:${b.period}`));
  const teacherDay = new Map<string, number>();
  for (const b of busy) if (b.teacher_id) teacherDay.set(`${b.teacher_id}:${b.day}`, (teacherDay.get(`${b.teacher_id}:${b.day}`) ?? 0) + 1);
  const grid = new Map<string, Cell>();
  let unplaced = 0;
  for (const l of sorted) {
    for (let n = 0; n < l.periods; n++) {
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
          if (room && roomBusy.has(`${room}:${day}:${p}`)) continue;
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
  return { grid, unplaced };
}

/** Exam days between two ISO dates: Sundays skipped, Saturdays only when allowed, then `gap` rest days kept between papers. */
export function examDays(from: string, to: string, saturday: boolean, gap: number): string[] {
  const days: string[] = [];
  for (let t = new Date(`${from}T00:00:00Z`); t <= new Date(`${to}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + 1)) {
    const wd = t.getUTCDay();
    if (wd === 0 || (wd === 6 && !saturday)) continue;
    days.push(t.toISOString().slice(0, 10));
  }
  return days.filter((_, i) => i % (gap + 1) === 0);
}
