"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requirePermission, permissionScope } from "@/lib/permissions";
import { audit, requireSchoolUser, type SessionUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { parseScale } from "@/lib/grading";

export async function createExam(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = z.object({ name: z.string().trim().min(3), term: z.string().trim().min(2), starts_on: z.iso.date(), ends_on: z.iso.date(), max_marks: z.coerce.number().int().min(5).max(200) })
    .refine((v) => v.ends_on >= v.starts_on).safeParse(Object.fromEntries(form));
  if (!d.success) redirect("/admin/exams?error=exam");
  const [e] = await sql<{ id: number }[]>`insert into exams (school_id, name, term, starts_on, ends_on) values (${user.schoolId}, ${d.data.name}, ${d.data.term}, ${d.data.starts_on}, ${d.data.ends_on}) returning id`;
  // a blank sheet for every student and subject they take
  await sql`
    insert into exam_marks (exam_id, student_id, subject_id, max_marks)
    select ${e.id}, s.id, ss.subject_id, ${d.data.max_marks} from students s join section_subjects ss on ss.section_id = s.section_id
    where s.school_id = ${user.schoolId} and s.status = 'active'`;
  await audit(user, "exam.created", "exam", e.id, { name: d.data.name });
  revalidatePath("/admin/exams");
  redirect(`/admin/exams?exam=${e.id}&created=1`);
}

export async function setExamStatus(examId: number, status: "scheduled" | "in_progress" | "marking") {
  const user = await requireSchoolUser(["school_admin"]);
  await sql`update exams set status = ${status} where id = ${examId} and school_id = ${user.schoolId} and status <> 'published'`;
  await audit(user, "exam.status_changed", "exam", examId, { status });
  revalidatePath("/admin/exams");
  redirect(`/admin/exams?exam=${examId}`);
}

/** Publish: refuses while marks are missing or invalid unless forced; then notifies families and students. */
export async function publishExam(examId: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const [c] = await sql<{ missing: number; invalid: number; name: string }[]>`
    select count(*) filter (where m.marks is null)::int as missing, count(*) filter (where m.marks > m.max_marks or m.marks < 0)::int as invalid, e.name
    from exams e left join exam_marks m on m.exam_id = e.id where e.id = ${examId} and e.school_id = ${user.schoolId} group by e.id`;
  if (!c) redirect("/admin/exams");
  if (c.invalid > 0) redirect(`/admin/exams?exam=${examId}&error=invalid`);
  if (c.missing > 0 && form.get("force") !== "on") redirect(`/admin/exams?exam=${examId}&error=missing&n=${c.missing}`);
  await sql`update exams set status = 'published', published_at = now() where id = ${examId}`;
  await sql`
    insert into notifications (user_id, title, body, link)
    select distinct u, 'Results published', ${`${c.name} results are now available.`}, case when u = s.user_id then '/student/results' else '/parent/results' end
    from students s left join guardians g on g.id = s.guardian_id cross join lateral unnest(array[s.user_id, g.user_id]) u
    where s.school_id = ${user.schoolId} and s.status = 'active' and u is not null`;
  await audit(user, "exam.published", "exam", examId, { missing: c.missing }, "warning");
  revalidatePath("/admin/exams");
  redirect(`/admin/exams?exam=${examId}&published=1`);
}

export async function unpublishExam(examId: number) {
  const user = await requireSchoolUser(["school_admin"]);
  await sql`update exams set status = 'marking', published_at = null where id = ${examId} and school_id = ${user.schoolId}`;
  await audit(user, "exam.unpublished", "exam", examId, {}, "warning");
  revalidatePath("/admin/exams");
  redirect(`/admin/exams?exam=${examId}`);
}

/** Ping the subject teachers of sheets that still have gaps. */
export async function remindTeachers(examId: number, classId: number, subjectId: number) {
  const user = await requireSchoolUser(["school_admin"]);
  const r = await sql`
    insert into notifications (user_id, title, body, link)
    select distinct e.user_id, 'Marks missing', ${"Please complete the marks for the current exam."}, '/teacher/gradebook?exam=' || ${examId} || '&section=' || se.id || '&subject=' || ${subjectId}
    from section_subjects ss join sections se on se.id = ss.section_id join employees e on e.id = ss.teacher_id
    where se.class_id = ${classId} and ss.subject_id = ${subjectId} and e.user_id is not null
      and exists (select 1 from exam_marks m join students s on s.id = m.student_id where m.exam_id = ${examId} and m.subject_id = ${subjectId} and s.section_id = se.id and m.marks is null)`;
  await audit(user, "exam.reminder_sent", "exam", examId, { classId, subjectId, teachers: r.count });
  redirect(`/admin/exams?exam=${examId}&reminded=${r.count}`);
}

export async function saveScale(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const scale = parseScale(String(form.get("scale") ?? ""));
  if (!scale) redirect("/admin/exams/grading?error=1");
  await sql`insert into school_settings (school_id, key, value) values (${user.schoolId}, 'grading_scale', ${sql.json(scale)})
    on conflict (school_id, key) do update set value = excluded.value, updated_at = now()`;
  await audit(user, "exam.grading_scale_saved", "school", user.schoolId);
  redirect("/admin/exams/grading?saved=1");
}

/** Shared by the admin sheet and the teacher gradebook. Teachers may only save their own section-subjects, and not after publishing. */
export async function saveMarks(examId: number, sectionId: number, subjectId: number, back: string, form: FormData) {
  const user: SessionUser = await requireSchoolUser(["school_admin", "teacher"]);
  await requirePermission(user, "exams.enter_marks");
  const scope = await permissionScope(user);
  const [ok] = await sql<{ status: string }[]>`
    select e.status from exams e join sections se on se.id = ${sectionId} join classes c on c.id = se.class_id
    where e.id = ${examId} and e.school_id = ${user.schoolId} and c.school_id = ${user.schoolId}
      and exists (select 1 from section_subjects ss where ss.section_id = se.id and ss.subject_id = ${subjectId})
      ${user.role === "teacher" ? sql`and exists (select 1 from section_subjects ss join employees em on em.id = ss.teacher_id where ss.section_id = se.id and ss.subject_id = ${subjectId} and em.user_id = ${user.id})` : sql``}`;
  const sep = back.includes("?") ? "&" : "?";
  if (!ok) redirect(`${back}${sep}error=access`);
  if (ok.status === "published" && user.role === "teacher") redirect(`${back}${sep}error=published`);
  const max = Math.min(1000, Math.max(1, Number(form.get("max_marks")) || 100));
  let bad = 0;
  const rows: { student_id: number; marks: number | null; remarks: string }[] = [];
  for (const [k, v] of form.entries()) {
    if (!k.startsWith("m_")) continue;
    const studentId = Number(k.slice(2));
    if (!Number.isInteger(studentId) || studentId <= 0) continue;
    const raw = String(v).trim().toUpperCase();
    const marks = raw === "" ? null : raw === "AB" ? 0 : Number(raw);
    if (marks !== null && (!Number.isFinite(marks) || marks < 0 || marks > max)) { bad++; continue; }
    rows.push({ student_id: studentId, marks, remarks: (raw === "AB" ? "Absent" : String(form.get(`r_${studentId}`) ?? "")).slice(0, 200) });
  }
  // The whole sheet in one statement; only students of this section are written.
  if (rows.length) {
    await sql`
      insert into exam_marks (exam_id, student_id, subject_id, marks, max_marks, remarks, entered_by)
      select ${examId}, s.id, ${subjectId}, r.marks, ${max}, r.remarks, ${user.id}
      from jsonb_to_recordset(${sql.json(rows)}) as r(student_id int, marks numeric, remarks text)
      join students s on s.id = r.student_id and s.section_id = ${sectionId}
      on conflict (exam_id, student_id, subject_id) do update set marks = excluded.marks, max_marks = excluded.max_marks, remarks = excluded.remarks, entered_by = excluded.entered_by
      ${scope === "own" ? sql`where exam_marks.entered_by = ${user.id}` : sql``}`;
  }
  await audit(user, "exam.marks_saved", "exam", examId, { sectionId, subjectId, rejected: bad });
  revalidatePath("/admin/exams");
  redirect(`${back}${sep}${bad ? `error=range&n=${bad}` : "saved=1"}`);
}
