import "server-only";
import { sql } from "@/lib/db";

export type Grant = { campus_id: number | null; campus: string | null; students: boolean; staff: boolean; finance: boolean; credentials: boolean };

/** The coordinator's assigned campus and the operations the school admin has granted. */
export async function getGrant(userId: number): Promise<Grant> {
  const [g] = await sql<Grant[]>`select g.campus_id, c.name as campus, g.students, g.staff, g.finance, g.credentials
    from coordinator_grants g left join campuses c on c.id = g.campus_id where g.user_id = ${userId}`;
  return g ?? { campus_id: null, campus: null, students: false, staff: false, finance: false, credentials: false };
}
