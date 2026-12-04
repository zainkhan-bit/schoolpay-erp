import "server-only";
import { sql } from "../db";

export async function getDocumentStats(schoolId: number) {
  const [k] = await sql<{ month: number; types: number; drafts: number; scans: number; revoked: number }[]>`
    select count(*) filter (where issued_at >= date_trunc('month', current_date) and status = 'issued')::int as month,
      count(distinct kind)::int as types,
      count(*) filter (where status = 'draft')::int as drafts,
      (select count(*) from audit_log where school_id = ${schoolId} and action = 'document.verified')::int as scans,
      count(*) filter (where status = 'revoked')::int as revoked
    from documents where school_id = ${schoolId}`;
  return k;
}

export type DocRow = { id: number; kind: string; serial_no: string; verify_code: string; title: string; status: string; issued_at: string; holder: string | null; ref: string | null; issued_by: string | null; revoke_reason: string | null };

export async function listDocuments(schoolId: number, f: { q?: string; kind?: string; status?: string; from?: string; to?: string; limit?: number } = {}) {
  const like = f.q ? `%${f.q}%` : null;
  return sql<DocRow[]>`
    select d.id, d.kind, d.serial_no, d.verify_code, d.title, d.status, d.issued_at::text,
      coalesce(s.full_name, e.name, d.data->>'candidate_name') as holder, coalesce(s.admission_no, e.employee_no) as ref, u.name as issued_by, d.data->>'revoke_reason' as revoke_reason
    from documents d left join students s on s.id = d.student_id left join employees e on e.id = d.employee_id left join users u on u.id = d.issued_by
    where d.school_id = ${schoolId}
      ${like ? sql`and (s.full_name ilike ${like} or e.name ilike ${like} or d.serial_no ilike ${like} or s.admission_no ilike ${like} or d.title ilike ${like})` : sql``}
      ${f.kind ? sql`and d.kind = ${f.kind}` : sql``}
      ${f.status ? sql`and d.status = ${f.status}` : sql``}
      ${f.from ? sql`and d.issued_at >= ${f.from}::date` : sql``}
      ${f.to ? sql`and d.issued_at < ${f.to}::date + 1` : sql``}
    order by (d.status = 'draft') desc, d.issued_at desc limit ${f.limit ?? 200}`;
}

export async function studentOptions(schoolId: number) {
  return sql<{ id: number; admission_no: string; full_name: string; label: string; joined_on: string }[]>`
    select s.id, s.admission_no, s.full_name, c.name || se.name as label, s.joined_on::text from students s
    left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
    where s.school_id = ${schoolId} and s.status in ('active','graduated','transferred') order by s.admission_no`;
}

export async function findStudentByAdmission(schoolId: number, input: string) {
  const adm = input.split("·")[0].trim().toUpperCase();
  const [s] = await sql<{ id: number; full_name: string; admission_no: string; joined_on: string; label: string | null; guardian: string | null }[]>`
    select s.id, s.full_name, s.admission_no, s.joined_on::text, c.name || ' ' || se.name as label, g.name as guardian
    from students s left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id left join guardians g on g.id = s.guardian_id
    where s.school_id = ${schoolId} and upper(s.admission_no) = ${adm}`;
  return s;
}
