import "server-only";
import { sql } from "../db";

export type TimetableConfig = { days: number; periods: number; start: string; length: number; breakAfter: number; breakMinutes: number; maxPerDay: number };
export const DEFAULT_TIMETABLE: TimetableConfig = { days: 6, periods: 7, start: "08:00", length: 40, breakAfter: 3, breakMinutes: 20, maxPerDay: 6 };

/** Weekly period bounds and weights by subject difficulty (Legacy parity 10). */
export const BOUNDS = { heavy: [5, 8], medium: [4, 6], light: [1, 3] } as const;
export const WEIGHT = { heavy: 3, medium: 2, light: 1 } as const;

export async function getTimetableConfig(schoolId: number): Promise<TimetableConfig> {
  const [row] = await sql<{ value: Partial<TimetableConfig> }[]>`select value from school_settings where school_id = ${schoolId} and key = 'timetable'`;
  return { ...DEFAULT_TIMETABLE, ...(row?.value ?? {}) };
}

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
