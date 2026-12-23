import "server-only";
import type { TransactionSql } from "postgres";
import { sql } from "./db";

const STAFF = ["teacher", "accountant", "hr_officer", "librarian", "transport_manager", "coordinator"];
const READERS: Record<string, string[]> = { all: [...STAFF, "parent", "student"], parents: ["parent"], students: ["student"], staff: STAFF, teachers: ["teacher"] };

export async function tellReaders(tx: TransactionSql, schoolId: number, n: { title: string; body: string; audience: string }) {
  const rows = await tx`insert into notifications (user_id, title, body, link)
    select id, ${`Notice: ${n.title}`}, ${n.body.slice(0, 140)}, '/notifications' from users
    where school_id = ${schoolId} and status = 'active' and role::text in ${tx(READERS[n.audience] ?? [])} returning id`;
  return rows.length;
}

/** Publishes announcements whose day has come and tells their readers, once. */
export async function publishDueNotices(schoolId: number) {
  return sql.begin(async (tx) => {
    const due = await tx<{ title: string; body: string; audience: string }[]>`
      update notices set status = 'published' where school_id = ${schoolId} and status = 'scheduled' and published_at <= now() returning title, body, audience`;
    for (const n of due) await tellReaders(tx, schoolId, n);
    return due.length;
  });
}
