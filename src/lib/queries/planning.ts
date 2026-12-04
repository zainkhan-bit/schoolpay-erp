import "server-only";
import { sql } from "../db";
import { DEFAULT_TIMETABLE, type TimetableConfig } from "../planning-core";

export { BOUNDS, DEFAULT_TIMETABLE, periodTimes, WEIGHT, type TimetableConfig } from "../planning-core";

export async function getTimetableConfig(schoolId: number): Promise<TimetableConfig> {
  const [row] = await sql<{ value: Partial<TimetableConfig> }[]>`select value from school_settings where school_id = ${schoolId} and key = 'timetable'`;
  return { ...DEFAULT_TIMETABLE, ...(row?.value ?? {}) };
}
