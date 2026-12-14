import "server-only";
import { sql } from "./db";

export async function requestTenantBackup(schoolId: number, actorId: number) {
  const [request] = await sql<{ id: number }[]>`
    insert into tenant_backups (school_id, requested_by)
    select id, ${actorId} from schools where id = ${schoolId}
    on conflict (school_id) where status in ('requested','running') do nothing returning id`;
  return request ?? null;
}

export async function verifiedTenantBackups(schoolId: number) {
  return sql<{ id: number; captured_at: string; verified_at: string }[]>`
    select id, captured_at::text, verified_at::text from tenant_backups
    where school_id = ${schoolId} and status = 'verified'
    order by captured_at desc limit 20`;
}
