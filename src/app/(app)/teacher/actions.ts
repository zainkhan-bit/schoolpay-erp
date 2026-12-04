"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { todayISO } from "@/lib/format";
import { getTeacher } from "@/lib/queries/teacher";

export async function createHomework(form: FormData) {
  const user = await requireSchoolUser(["teacher"]);
  const t = await getTeacher(user.id);
  const [sec, sub] = String(form.get("target") ?? "").split(":").map(Number);
  const d = z.object({ title: z.string().trim().min(3).max(120), instructions: z.string().trim().max(2000), due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), max_points: z.coerce.number().int().min(1).max(100) })
    .safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/teacher/homework?error=${String(d.error.issues[0]?.path[0] ?? "form")}#new`);
  if (d.data.due_on < todayISO()) redirect("/teacher/homework?error=due_on#new");
  const [ok] = await sql`select 1 from section_subjects where section_id = ${sec} and subject_id = ${sub} and teacher_id = ${t.employeeId}`;
  if (!ok) redirect("/teacher/homework?error=target#new");
  const [h] = await sql<{ id: number }[]>`insert into homework (school_id, section_id, subject_id, teacher_id, title, instructions, due_on, max_points)
    values (${user.schoolId}, ${sec}, ${sub}, ${t.employeeId}, ${d.data.title}, ${d.data.instructions}, ${d.data.due_on}, ${d.data.max_points}) returning id`;
  await sql`insert into notifications (user_id, title, body, link)
    select u, ${`New homework: ${d.data.title}`}, ${`Due ${d.data.due_on}`}, '/student/homework' from (
      select s.user_id as u from students s where s.section_id = ${sec} and s.status = 'active' and s.user_id is not null
      union select g.user_id from students s join guardians g on g.id = s.guardian_id where s.section_id = ${sec} and s.status = 'active' and g.user_id is not null) x`;
  await audit(user, "homework.created", "homework", h.id);
  revalidatePath("/teacher/homework");
  redirect(`/teacher/homework/${h.id}?created=1`);
}

export async function gradeSubmissions(homeworkId: number, form: FormData) {
  const user = await requireSchoolUser(["teacher"]);
  const t = await getTeacher(user.id);
  const [h] = await sql<{ max_points: number; title: string }[]>`select max_points, title from homework where id = ${homeworkId} and teacher_id = ${t.employeeId}`;
  if (!h) redirect("/teacher/homework");
  let saved = 0, bad = 0;
  for (const [k, v] of form.entries()) {
    if (!k.startsWith("p_")) continue;
    const id = Number(k.slice(2));
    const raw = String(v).trim();
    if (raw === "") continue;
    const pts = Number(raw);
    if (!Number.isInteger(pts) || pts < 0 || pts > h.max_points) { bad++; continue; }
    const fb = String(form.get(`f_${id}`) ?? "").slice(0, 500);
    const [row] = await sql<{ user_id: number | null; guardian: number | null }[]>`
      update homework_submissions x set points = ${pts}, feedback = ${fb}, status = 'returned' from students s left join guardians g on g.id = s.guardian_id
      where x.id = ${id} and x.homework_id = ${homeworkId} and s.id = x.student_id and (x.points is distinct from ${pts} or x.feedback <> ${fb} or x.status <> 'returned')
      returning s.user_id, g.user_id as guardian`;
    if (row) {
      saved++;
      for (const u of [row.user_id, row.guardian]) if (u) await sql`insert into notifications (user_id, title, body, link) values (${u}, ${`Homework returned: ${h.title}`}, ${`${pts}/${h.max_points}${fb ? ` · ${fb.slice(0, 80)}` : ""}`}, '/student/homework')`;
    }
  }
  await audit(user, "homework.graded", "homework", homeworkId, { saved, rejected: bad });
  revalidatePath(`/teacher/homework/${homeworkId}`);
  redirect(`/teacher/homework/${homeworkId}?${bad ? `error=range&n=${bad}` : `saved=${saved}`}`);
}
