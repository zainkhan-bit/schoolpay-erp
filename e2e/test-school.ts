import postgres from "postgres";
import { addDays } from "../src/lib/date-range";

/** A small school created for one test run, so tests never change the demo schools. Spec files run in one worker share this connection, so none of them closes it. */
// The website counts its days in Karachi, so current_date here must too: otherwise the tests fail between midnight in Karachi and midnight UTC.
// A statement that waits for a lock says so after 20 seconds, instead of leaving only a test that ran out of time.
export const db = postgres(process.env.DATABASE_URL!, { max: 3, idle_timeout: 5, connection: { statement_timeout: 20_000, TimeZone: "Asia/Karachi" }, types: { numeric: { to: 1700, from: [1700], serialize: String, parse: Number } } });
export const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
export { addDays };

export type TestSchool = Awaited<ReturnType<typeof testSchool>>;
export async function testSchool(tag: string, classes: readonly (readonly [grade: number, sections: string[], capacity: number])[], opts: { percent?: number; nextYear?: boolean; id?: number } = {}) {
  const run = `${tag}-${Date.now().toString(36)}`;
  const [{ id }] = await db<{ id: number }[]>`insert into schools (id, name, slug, plan_id, setup_completed_at) select coalesce(${opts.id ?? null}::int, nextval(pg_get_serial_sequence('schools', 'id')))::int, ${`Test ${run}`}, ${run}, plan_id, now() from schools where id = 1 returning id`;
  await db`insert into subscriptions (school_id, plan_id, status, renews_on, amount) select ${id}, plan_id, 'active', ${addDays(today, 300)}, amount from subscriptions where school_id = 1 limit 1`;
  await db`insert into role_permissions (school_id, role, permission, allowed) select ${id}, role, permission, allowed from role_permissions where school_id = 1`;
  const user = async (name: string, role: string) => {
    const email = `${run}-${name.toLowerCase().replace(/\W/g, "")}@e2e.test`;
    const [u] = await db<{ id: number }[]>`insert into users (school_id, name, email, password_hash, role, onboarded_at, activated_at)
      select ${id}, ${name}, ${email}, password_hash, ${role}::user_role, now(), now() from users where email = 'admin@cedar.edu.pk' returning id`;
    return { id: u.id, email, name };
  };
  const year = async (name: string, from: string, to: string, current: boolean) =>
    (await db<{ id: number }[]>`insert into academic_years (school_id, name, starts_on, ends_on, current_term, is_current) values (${id}, ${name}, ${from}, ${to}, 'Term 1', ${current}) returning id`)[0].id;
  const admin = await user("Office Admin", "school_admin");
  const year1 = await year("2090–91", addDays(today, -330), addDays(today, 30), true);
  const year2 = opts.nextYear ? await year("2091–92", addDays(today, 31), addDays(today, 390), false) : 0;
  if (opts.percent) await db`insert into passing_policies (school_id, academic_year_id, percent) values (${id}, ${year1}, ${opts.percent})`;
  const section: Record<string, number> = {}, cls: Record<number, number> = {}, subject: Record<string, number> = {}, student: Record<string, number> = {};
  for (const [grade, names, cap] of classes) {
    [{ id: cls[grade] }] = await db<{ id: number }[]>`insert into classes (school_id, name, grade_level) values (${id}, ${`Grade ${grade}`}, ${grade}) returning id`;
    for (const n of names) [{ id: section[`${grade}${n}`] }] = await db<{ id: number }[]>`insert into sections (class_id, name, capacity) values (${cls[grade]}, ${n}, ${cap}) returning id`;
  }
  for (const n of ["Mathematics", "English"]) {
    [{ id: subject[n] }] = await db<{ id: number }[]>`insert into subjects (school_id, name, code) values (${id}, ${n}, ${n.slice(0, 3).toUpperCase()}) returning id`;
    for (const s of Object.values(section)) await db`insert into section_subjects (section_id, subject_id) values (${s}, ${subject[n]})`;
  }
  const [{ id: exam }] = await db<{ id: number }[]>`insert into exams (school_id, name, term, starts_on, ends_on, status, is_final) values (${id}, 'Final Examination', 'Final', ${addDays(today, -12)}, ${addDays(today, -4)}, 'marking', true) returning id`;
  const addStudent = async (name: string, sec: string, roll: number, marks?: readonly [number | null, number | null]) => {
    const [s] = await db<{ id: number }[]>`insert into students (school_id, admission_no, full_name, gender, section_id, roll_no, joined_on) values (${id}, ${`T-${name}`}, ${`${name} Tester`}, 'male', ${section[sec]}, ${roll}, ${addDays(today, -150)}) returning id`;
    student[name] = s.id;
    if (marks) await db`insert into exam_marks (exam_id, student_id, subject_id, marks, max_marks) values (${exam}, ${s.id}, ${subject.Mathematics}, ${marks[0]}, 100), (${exam}, ${s.id}, ${subject.English}, ${marks[1]}, 100)`;
    return s.id;
  };
  /** A teacher who can sign in and, with a section, teaches its first subject. */
  const teacher = async (name: string, sec?: string) => {
    const u = await user(name, "teacher");
    const [e] = await db<{ id: number }[]>`insert into employees (school_id, user_id, employee_no, name, designation, department, joined_on) values (${id}, ${u.id}, ${`E-${name}`}, ${name}, 'Teacher', 'Academics', ${addDays(today, -400)}) returning id`;
    if (sec) await db`update section_subjects set teacher_id = ${e.id} where section_id = ${section[sec]} and subject_id = ${subject.Mathematics}`;
    return { ...u, employee: e.id };
  };
  return { id, run, teacher, admin, user, year1, year2, section, cls, subject, student, exam, addStudent };
}
export const promotionCase = async (studentId: number) => (await db<{ id: number; state: string; outcome: string; reason: string; percent: number; pass_percent: number | null; flag: string | null; to_section_id: number | null; to_enrollment_id: number | null; forced: boolean; decided_by: number | null; decision_reason: string; overridden_rule: string }[]>`select * from promotion_cases where student_id = ${studentId}`)[0];
