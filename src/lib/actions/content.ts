"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";

async function teacher() {
  const user = await requireSchoolUser(["teacher"]);
  const [e] = await sql<{ id: number }[]>`select id from employees where user_id = ${user.id}`;
  if (!e) redirect("/forbidden");
  return { user, employeeId: e.id };
}

export async function saveContent(form: FormData) {
  const { user, employeeId } = await teacher();
  const d = z.object({
    course: z.string().regex(/^\d+:\d+$/),
    topic: z.string().trim().min(3).max(120),
    kind: z.enum(["notes", "video", "link", "worksheet", "slides"]),
    body: z.string().trim().min(10).max(8000),
    url: z.union([z.literal(""), z.url().refine((u) => u.startsWith("https://"), "Use an https link.")]).default(""),
    intent: z.enum(["publish", "draft"]),
  }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/teacher/content?error=${String(d.error.issues[0]?.path[0] ?? "form")}#new`);
  if ((d.data.kind === "video" || d.data.kind === "link") && !d.data.url) redirect("/teacher/content?error=url#new");
  const [sectionId, subjectId] = d.data.course.split(":").map(Number);
  const [own] = await sql`select 1 from section_subjects where section_id = ${sectionId} and subject_id = ${subjectId} and teacher_id = ${employeeId}`;
  if (!own) redirect("/teacher/content?error=course#new");
  const status = d.data.intent === "publish" ? "published" : "draft";
  const [c] = await sql<{ id: number }[]>`insert into course_content (school_id, section_id, subject_id, teacher_id, topic, kind, body, url, status)
    values (${user.schoolId}, ${sectionId}, ${subjectId}, ${employeeId}, ${d.data.topic}, ${d.data.kind}, ${d.data.body}, ${d.data.url}, ${status}) returning id`;
  if (status === "published") await notifySection(sectionId, d.data.topic);
  await audit(user, `content.${status}`, "course_content", c.id, { section: sectionId, subject: subjectId });
  revalidatePath("/student/resources");
  redirect(`/teacher/content?${status}=${c.id}`);
}

async function notifySection(sectionId: number, topic: string) {
  await sql`insert into notifications (user_id, title, body, link)
    select s.user_id, 'New learning resource', ${topic}, '/student/resources' from students s where s.section_id = ${sectionId} and s.user_id is not null and s.status = 'active'`;
}

export async function setContentStatus(id: number, status: "published" | "draft") {
  const { user, employeeId } = await teacher();
  const [c] = await sql<{ section_id: number; topic: string }[]>`update course_content set status = ${status} where id = ${id} and teacher_id = ${employeeId} returning section_id, topic`;
  if (!c) redirect("/teacher/content?error=missing");
  if (status === "published") await notifySection(c.section_id, c.topic);
  await audit(user, `content.${status}`, "course_content", id);
  revalidatePath("/student/resources");
  redirect(`/teacher/content?${status}=${id}`);
}

export async function deleteContent(id: number) {
  const { user, employeeId } = await teacher();
  await sql`delete from course_content where id = ${id} and teacher_id = ${employeeId}`;
  await audit(user, "content.deleted", "course_content", id);
  redirect("/teacher/content?deleted=1");
}
