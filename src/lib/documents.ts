import "server-only";
import { randomBytes } from "node:crypto";
import { asPublic, sql, withSchool } from "./db";
import { date, longDate, pkr } from "./format";

export const DOC_KINDS: Record<string, string> = {
  completion_certificate: "Completion certificate",
  character_certificate: "Character certificate",
  leaving_certificate: "School leaving certificate",
  id_card: "Student ID card",
  offer_letter: "Offer letter",
  appointment_letter: "Appointment letter",
  report_card: "Report card",
  other: "Document",
};

export type DocRecord = {
  id: number; school_id: number; kind: string; serial_no: string; verify_code: string; title: string; status: string; issued_at: string;
  data: Record<string, string>; student_id: number | null; employee_id: number | null; issued_by: string | null;
  school: string; school_city: string; school_address: string; school_phone: string;
};

const select = () => sql`
  select d.id, d.school_id, d.kind, d.serial_no, d.verify_code, d.title, d.status, d.issued_at::text, d.data, d.student_id, d.employee_id, u.name as issued_by,
    sc.name as school, sc.city as school_city, sc.address as school_address, sc.phone as school_phone
  from documents d join schools sc on sc.id = d.school_id left join users u on u.id = d.issued_by`;

export async function getDocumentBySerial(serial: string) {
  const [d] = await sql<DocRecord[]>`${select()} where d.serial_no = ${serial}`;
  return d;
}
export async function getDocumentByCode(code: string) {
  // Anyone holding the printed code may check it, so the code decides which school to look in.
  const [found] = await asPublic(() => sql<{ school: number | null }[]>`select document_school(${code}) as school`);
  if (!found?.school) return undefined;
  const [d] = await withSchool(found.school, () => sql<DocRecord[]>`${select()} where upper(d.verify_code) = upper(${code}) and d.school_id = ${found.school}`);
  return d;
}

/** Template placeholders resolved from the student/employee record, overridable by the document's own data. */
export async function documentVars(d: Pick<DocRecord, "school_id" | "student_id" | "employee_id" | "data" | "issued_at" | "school">) {
  const vars: Record<string, string> = { school_name: d.school, issue_date: longDate(d.issued_at.slice(0, 10)) };
  const [ay] = await sql<{ name: string }[]>`select name from academic_years where school_id = ${d.school_id} order by is_current desc, starts_on desc limit 1`;
  vars.academic_year = ay?.name ?? "";
  if (d.student_id) {
    const [s] = await sql<{ full_name: string; admission_no: string; gender: string; dob: string | null; class_name: string; guardian: string | null; blood_group: string | null; admitted_on: string | null }[]>`
      select s.full_name, s.admission_no, s.gender, s.date_of_birth::text as dob, c.name || ' ' || se.name as class_name, g.name as guardian, s.blood_group, s.joined_on::text as admitted_on
      from students s left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id left join guardians g on g.id = s.guardian_id where s.id = ${d.student_id}`;
    if (s) Object.assign(vars, {
      student_name: s.full_name, admission_no: s.admission_no, class_name: s.class_name ?? "", guardian_name: s.guardian ?? "",
      pronoun: s.gender === "male" ? "he" : "she", date_of_birth: s.dob ? date(s.dob) : "", blood_group: s.blood_group ?? "", admitted_on: s.admitted_on ? date(s.admitted_on) : "",
    });
  }
  if (d.employee_id) {
    const [e] = await sql<{ name: string; designation: string; department: string; joined_on: string; gross: number; employee_no: string }[]>`
      select name, designation, department, joined_on::text, basic_salary + allowances as gross, employee_no from employees where id = ${d.employee_id}`;
    if (e) Object.assign(vars, { employee_name: e.name, designation: e.designation, department: e.department, joining_date: longDate(e.joined_on), salary: pkr(e.gross), employee_no: e.employee_no });
  }
  return { ...vars, ...(d.data ?? {}) };
}

export function fillTemplate(body: string, vars: Record<string, string>) {
  return body.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k] ?? "");
}

export async function getTemplate(schoolId: number, kind: string) {
  const [t] = await sql<{ id: number; kind: string; name: string; body: string; settings: Record<string, unknown> }[]>`
    select id, kind, name, body, settings from document_templates where school_id = ${schoolId} and kind = ${kind}`;
  return t;
}

export async function issueDocument(input: { schoolId: number; userId: number; kind: string; title: string; studentId?: number | null; employeeId?: number | null; data?: Record<string, string> }) {
  const [sc] = await sql<{ slug: string }[]>`select slug from schools where id = ${input.schoolId}`;
  const prefix = (sc?.slug ?? "sch").replace(/[^a-z]/gi, "").slice(0, 3).toUpperCase();
  // Serials and verify codes are unique across all schools; two schools can share a prefix and two issues can run at once,
  // so a clash just retries with fresh random parts instead of failing the request.
  for (let attempt = 0; ; attempt++) {
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int + 1 as n from documents where school_id = ${input.schoolId}`;
    const serial = `${prefix}-${new Date().getFullYear()}-${String(n + 100).padStart(4, "0")}-${randomBytes(attempt ? 3 : 1).toString("hex").toUpperCase()}`;
    const code = randomBytes(5).toString("hex").toUpperCase();
    try {
      const [d] = await sql<{ id: number; serial_no: string }[]>`
        insert into documents (school_id, kind, serial_no, verify_code, student_id, employee_id, title, data, issued_by)
        values (${input.schoolId}, ${input.kind}, ${serial}, ${code}, ${input.studentId ?? null}, ${input.employeeId ?? null}, ${input.title}, ${sql.json(input.data ?? {})}, ${input.userId})
        returning id, serial_no`;
      return d;
    } catch (e) {
      if ((e as { code?: string }).code !== "23505" || attempt >= 4) throw e;
    }
  }
}
