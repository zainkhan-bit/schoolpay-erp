import "server-only";
import { cache } from "react";
import { sql } from "../db";

export type SchoolContext = { yearName: string; term: string; campus: string } | null;

export const getSchoolContext = cache(async (schoolId: number | null): Promise<SchoolContext> => {
  if (!schoolId) return null;
  const [row] = await sql<{ year_name: string; term: string; campus: string }[]>`
    select ay.name as year_name, ay.current_term as term,
      coalesce((select name from campuses where school_id = ${schoolId} and is_main limit 1), 'Main campus') as campus
    from academic_years ay where ay.school_id = ${schoolId} and ay.is_current limit 1`;
  return row ? { yearName: row.year_name, term: row.term, campus: row.campus } : null;
});

export const getUnreadCounts = cache(async (userId: number) => {
  const [row] = await sql<{ notifications: number; messages: number }[]>`
    select
      (select count(*) from notifications where user_id = ${userId} and read_at is null)::int as notifications,
      (select count(*) from messages where recipient_id = ${userId} and read_at is null)::int as messages`;
  return row ?? { notifications: 0, messages: 0 };
});
