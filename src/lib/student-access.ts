import "server-only";
import type { TransactionSql } from "postgres";

/** What a student keeps from the school ends when they leave it: the bus seat, the login and every open session. */
export async function closeStudentAccess(tx: TransactionSql, schoolId: number, studentId: number) {
  await tx`delete from transport_assignments where student_id = (select id from students where id = ${studentId} and school_id = ${schoolId})`;
  const [u] = await tx<{ id: number }[]>`
    update users set status = 'disabled' where id = (select user_id from students where id = ${studentId} and school_id = ${schoolId}) and status <> 'disabled' returning id`;
  if (u) await tx`delete from sessions where user_id = ${u.id}`;
}
