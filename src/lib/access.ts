import "server-only";
import { sql } from "./db";
import type { SessionUser } from "./auth";

const STAFF = ["school_admin", "accountant", "teacher", "hr_officer", "librarian", "transport_manager"];

/** Can this user see records for the given student? */
export async function canViewStudent(user: SessionUser, studentId: number) {
  const [s] = await sql<{ school_id: number; user_id: number | null; guardian_user_id: number | null }[]>`
    select s.school_id, s.user_id, g.user_id as guardian_user_id
    from students s left join guardians g on g.id = s.guardian_id where s.id = ${studentId}`;
  if (!s) return false;
  if (user.role === "super_admin") return false;
  if (s.school_id !== user.schoolId) return false;
  if (user.role === "teacher") {
    const [assigned] = await sql`select 1 from students s
      join employees e on e.user_id = ${user.id} and e.school_id = s.school_id
      join sections se on se.id = s.section_id
      where s.id = ${studentId} and s.school_id = ${user.schoolId}
        and (se.class_teacher_id = e.id or exists (
          select 1 from section_subjects ss where ss.section_id = se.id and ss.teacher_id = e.id
        ))`;
    return Boolean(assigned);
  }
  if (STAFF.includes(user.role)) return true;
  if (user.role === "parent") return s.guardian_user_id === user.id;
  if (user.role === "student") return s.user_id === user.id;
  return false;
}

/** Fee records (challans, receipts): finance staff, and the student's own family. */
export async function canViewStudentFees(user: SessionUser, studentId: number) {
  if (!["school_admin", "accountant", "parent", "student"].includes(user.role)) return false;
  return canViewStudent(user, studentId);
}

/** Children linked to a parent account. */
export async function getChildrenForParent(userId: number) {
  return sql<{ id: number; full_name: string; class_label: string; section_id: number | null; admission_no: string; roll_no: number | null }[]>`
    select s.id, s.full_name, coalesce(c.name || se.name, '—') as class_label, s.section_id, s.admission_no, s.roll_no
    from students s join guardians g on g.id = s.guardian_id
    left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
    where g.user_id = ${userId} and s.status = 'active' order by s.id`;
}

/** Student record for a student login. */
export async function getStudentForUser(userId: number) {
  const [s] = await sql<{ id: number; full_name: string; class_label: string; section_id: number | null; admission_no: string; roll_no: number | null; school_id: number }[]>`
    select s.id, s.full_name, coalesce(c.name || se.name, '—') as class_label, s.section_id, s.admission_no, s.roll_no, s.school_id
    from students s left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
    where s.user_id = ${userId}`;
  return s ?? null;
}
