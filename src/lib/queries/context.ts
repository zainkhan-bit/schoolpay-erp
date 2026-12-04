import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { sql } from "../db";

export type SchoolContext = { yearName: string; term: string; campus: string } | null;

export const getSchoolContext = cache(async (schoolId: number | null): Promise<SchoolContext> => {
  if (!schoolId) return null;
  const picked = Number((await cookies()).get("sp_campus")?.value) || 0;
  const [row] = await sql<{ year_name: string; term: string; campus: string }[]>`
    select ay.name as year_name, ay.current_term as term,
      coalesce((select name from campuses where school_id = ${schoolId} and id = ${picked} and status = 'active'),
        (select name from campuses where school_id = ${schoolId} and is_main limit 1), 'Main campus') as campus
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

/** Campuses a user may switch between: their assigned campus if they have one, otherwise every active campus. */
export const allowedCampuses = cache(async (userId: number, schoolId: number) => {
  return sql<{ id: number; name: string; address: string; is_main: boolean }[]>`
    select c.id, c.name, c.address, c.is_main from campuses c join users u on u.id = ${userId}
    where c.school_id = ${schoolId} and c.status = 'active' and (u.campus_id is null or u.campus_id = c.id or u.role = 'school_admin')
    order by c.is_main desc, c.name`;
});

export const currentCampusId = cache(async (schoolId: number) => {
  const picked = Number((await cookies()).get("sp_campus")?.value) || 0;
  const [c] = await sql<{ id: number }[]>`select id from campuses where school_id = ${schoolId} and status = 'active' and (id = ${picked} or is_main) order by (id = ${picked}) desc limit 1`;
  return c?.id ?? null;
});
