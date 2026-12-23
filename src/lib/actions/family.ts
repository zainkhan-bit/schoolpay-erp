"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { canViewStudent } from "../access";
import { audit, requireSchoolUser } from "../auth";
import { sql, together } from "../db";
import { addDays } from "../date-range";
import { todayISO } from "../format";

// ── Leave ───────────────────────────────────────────────────────────────
export async function requestLeave(studentId: number, form: FormData) {
  const user = await requireSchoolUser(["parent"]);
  if (!(await canViewStudent(user, studentId))) redirect("/parent");
  const back = `/parent/attendance?child=${studentId}`;
  const d = z.object({ from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().trim().min(5).max(300) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`${back}&error=${String(d.error.issues[0]?.path[0] ?? "form")}#leave`);
  if (d.data.to_date < d.data.from_date) redirect(`${back}&error=range#leave`);
  if (d.data.from_date < addDays(todayISO(), -7)) redirect(`${back}&error=past#leave`);
  const [l] = await sql<{ id: number }[]>`insert into student_leave (school_id, student_id, from_date, to_date, reason, requested_by) values (${user.schoolId}, ${studentId}, ${d.data.from_date}, ${d.data.to_date}, ${d.data.reason}, ${user.id}) returning id`;
  await sql`insert into notifications (user_id, title, body, link)
    select e.user_id, 'Leave request', (select full_name from students where id = ${studentId}) || ': ' || ${d.data.from_date} || ' to ' || ${d.data.to_date}, '/teacher/attendance'
    from students s join sections se on se.id = s.section_id join employees e on e.id = section_teacher_on(se.id, ${todayISO()}) where s.id = ${studentId} and e.user_id is not null`;
  await audit(user, "leave.requested", "student", studentId, { id: l.id });
  redirect(`${back}&requested=1#leave`);
}

export async function decideLeave(id: number, decision: "approved" | "rejected") {
  const user = await requireSchoolUser(["teacher", "school_admin"]);
  const [l] = await sql<{ student_id: number; from_date: string; to_date: string; requested_by: number | null; section_id: number | null }[]>`
    select l.student_id, l.from_date::text, l.to_date::text, l.requested_by, s.section_id from student_leave l join students s on s.id = l.student_id where l.id = ${id} and l.school_id = ${user.schoolId} and l.status = 'pending'`;
  if (!l) redirect("/teacher/attendance");
  if (user.role === "teacher") {
    const [ok] = await sql`select 1 from sections se join employees e on e.id in (section_teacher_on(se.id, ${todayISO()}), standing_teacher_on(se.id, ${todayISO()})) where se.id = ${l.section_id} and e.user_id = ${user.id}`;
    if (!ok) redirect("/teacher/attendance?error=leave");
  }
  await together(async () => {
    const { count } = await sql`update student_leave set status = ${decision}, decided_by = ${user.id} where id = ${id} and status = 'pending'`;
    if (!count) return; // somebody else decided it a moment ago
    if (decision === "approved") {
      await sql`insert into attendance (school_id, student_id, on_date, status, source, note, marked_by)
        select ${user.schoolId}, ${l.student_id}, d::date, 'leave', 'manual', 'Approved leave', ${user.id}
        from generate_series(${l.from_date}::date, ${l.to_date}::date, interval '1 day') d where extract(isodow from d) < 7
        on conflict (student_id, on_date) do update set status = 'leave', note = 'Approved leave'`;
    }
    if (l.requested_by) await sql`insert into notifications (user_id, title, body, link) values (${l.requested_by}, ${`Leave ${decision}`}, ${`${l.from_date} to ${l.to_date}`}, '/parent/attendance')`;
    await audit(user, `leave.${decision}`, "student", l.student_id, { id });
  });
  redirect(`/teacher/attendance?leave=${decision}`);
}

// ── Student homework ────────────────────────────────────────────────────
export async function submitHomework(homeworkId: number, form: FormData) {
  const user = await requireSchoolUser(["student"]);
  const content = String(form.get("content") ?? "").trim();
  const link = String(form.get("link") ?? "").trim();
  if (content.length < 3 && !link) redirect(`/student/homework?open=${homeworkId}&error=empty`);
  if (link && !/^https:\/\/\S+$/.test(link)) redirect(`/student/homework?open=${homeworkId}&error=link`);
  const [h] = await sql<{ due_on: string; student_id: number; teacher_user: number | null; title: string }[]>`
    select h.due_on::text, s.id as student_id, e.user_id as teacher_user, h.title from homework h join students s on s.section_id = h.section_id and s.user_id = ${user.id}
    left join employees e on e.id = h.teacher_id where h.id = ${homeworkId}`;
  if (!h) redirect("/student/homework");
  const [ex] = await sql<{ status: string }[]>`select status from homework_submissions where homework_id = ${homeworkId} and student_id = ${h.student_id}`;
  if (ex && ["graded", "returned"].includes(ex.status)) redirect(`/student/homework?open=${homeworkId}&error=graded`);
  const late = todayISO() > h.due_on;
  await sql`insert into homework_submissions (homework_id, student_id, content, link, status) values (${homeworkId}, ${h.student_id}, ${content}, ${link}, ${late ? "late" : "submitted"})
    on conflict (homework_id, student_id) do update set content = excluded.content, link = excluded.link, status = excluded.status, submitted_at = now()`;
  if (h.teacher_user && !ex) await sql`insert into notifications (user_id, title, body, link) values (${h.teacher_user}, ${`New submission: ${h.title}`}, ${user.name}, ${`/teacher/homework/${homeworkId}`})`;
  await audit(user, "homework.submitted", "homework", homeworkId, { late });
  redirect(`/student/homework?submitted=${homeworkId}`);
}
