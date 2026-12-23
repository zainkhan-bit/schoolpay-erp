import "server-only";
import { sql } from "../db";

export type Application = {
  id: number; ref_no: string; student_name: string; gender: string; date_of_birth: Date | null;
  applying_class_id: number | null; applying_class: string | null; applying_section: string; previous_school: string;
  guardian_name: string; guardian_relationship: string; guardian_phone: string; guardian_email: string; guardian_cnic: string;
  address: string; needs_transport: boolean; placement_score: number | null; interview_passed: boolean | null; notes: string;
  status: string; decision_note: string; reviewed_by_name: string | null; reviewed_at: Date | null; student_id: number | null;
  source: string; submitted_at: Date;
};

export async function listApplications(schoolId: number, status?: string) {
  return sql<(Application & { checks_done: number; checks_total: number })[]>`
    select a.*, c.name as applying_class, u.name as reviewed_by_name,
      (select count(*) from application_checks k where k.application_id = a.id and k.done)::int as checks_done,
      (select count(*) from application_checks k where k.application_id = a.id)::int as checks_total
    from applications a left join classes c on c.id = a.applying_class_id left join users u on u.id = a.reviewed_by
    where a.school_id = ${schoolId} ${status && status !== "all" ? (status === "open" ? sql`and a.status in ('submitted','under_review')` : sql`and a.status = ${status}`) : sql``}
    order by case when a.status in ('submitted','under_review') then 0 else 1 end, a.submitted_at desc`;
}

export async function getApplication(schoolId: number, ref: string) {
  const [a] = await sql<Application[]>`
    select a.*, c.name as applying_class, u.name as reviewed_by_name
    from applications a left join classes c on c.id = a.applying_class_id left join users u on u.id = a.reviewed_by
    where a.school_id = ${schoolId} and a.ref_no = ${ref}`;
  if (!a) return null;
  const checks = await sql<{ id: number; label: string; result: string; done: boolean }[]>`
    select id, label, result, done from application_checks where application_id = ${a.id} order by sort, id`;
  return { app: a, checks, duplicates: (await findDuplicates(schoolId, a)).filter((d) => d.id !== a.student_id) };
}

/** Students already on record who may be the same child: the same name, with the same birthday, guardian phone or CNIC, or with no birthday to compare. */
export async function findDuplicates(schoolId: number, a: Pick<Application, "student_name" | "date_of_birth" | "guardian_phone" | "guardian_cnic">) {
  const digits = (v: string | null) => (v ?? "").replace(/\D/g, "").slice(-10);
  return sql<{ id: number; full_name: string; admission_no: string; status: string }[]>`
    select s.id, s.full_name, s.admission_no, s.status::text as status from students s left join guardians g on g.id = s.guardian_id
    where s.school_id = ${schoolId} and lower(regexp_replace(trim(s.full_name), '\\s+', ' ', 'g')) = lower(regexp_replace(trim(${a.student_name}), '\\s+', ' ', 'g'))
      and (${a.date_of_birth}::date is null or s.date_of_birth is null or s.date_of_birth = ${a.date_of_birth}::date
        or (${digits(a.guardian_phone)} <> '' and right(regexp_replace(g.phone, '\\D', '', 'g'), 10) = ${digits(a.guardian_phone)})
        or (${digits(a.guardian_cnic)} <> '' and right(regexp_replace(g.cnic, '\\D', '', 'g'), 10) = ${digits(a.guardian_cnic)}))
    order by s.id limit 5`;
}

export async function admissionCounts(schoolId: number) {
  return sql<{ status: string; n: number }[]>`select status, count(*)::int as n from applications where school_id = ${schoolId} group by status`;
}
