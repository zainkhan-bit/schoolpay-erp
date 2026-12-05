"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";

export async function createClassSection(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = z.object({ grade: z.coerce.number().int().min(0).max(14), section: z.string().trim().regex(/^[A-Z]{1,2}$/i), room: z.string().trim().max(20), capacity: z.coerce.number().int().min(5).max(80) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect("/admin/academics?error=class");
  const name = d.data.grade === 0 ? "Nursery" : `Grade ${d.data.grade}`;
  const [cls] = await sql<{ id: number }[]>`
    insert into classes (school_id, name, grade_level) values (${user.schoolId}, ${name}, ${d.data.grade})
    on conflict (school_id, name) do update set grade_level = excluded.grade_level returning id`;
  const [exists] = await sql`select 1 from sections where class_id = ${cls.id} and name = ${d.data.section.toUpperCase()}`;
  if (exists) redirect("/admin/academics?error=exists");
  const [sec] = await sql<{ id: number }[]>`insert into sections (class_id, name, room, capacity) values (${cls.id}, ${d.data.section.toUpperCase()}, ${d.data.room}, ${d.data.capacity}) returning id`;
  await audit(user, "academics.section_created", "section", sec.id, { name: `${name}${d.data.section}` });
  revalidatePath("/admin/academics");
  redirect(`/admin/academics/sections/${sec.id}?created=1`);
}

export async function createSubject(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = z.object({ name: z.string().trim().min(2), code: z.string().trim().min(2).max(6), difficulty: z.enum(["light", "medium", "heavy"]) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect("/admin/academics?error=subject");
  await sql`insert into subjects (school_id, name, code, difficulty) values (${user.schoolId}, ${d.data.name}, ${d.data.code.toUpperCase()}, ${d.data.difficulty}) on conflict do nothing`;
  await audit(user, "academics.subject_created", "subject", d.data.code);
  revalidatePath("/admin/academics");
  redirect("/admin/academics?subject=1");
}

export async function updateSection(sectionId: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const [sec] = await sql`select se.id from sections se join classes c on c.id = se.class_id where se.id = ${sectionId} and c.school_id = ${user.schoolId}`;
  if (!sec) return;
  const teacher = Number(form.get("class_teacher_id")) || null;
  // Every teacher and subject id in the form must belong to this school.
  const teacherIds = [teacher, Number(form.get("add_teacher")) || null, ...[...form.entries()].filter(([k]) => k.startsWith("subj_")).map(([, v]) => Number(v) || null)].filter((x): x is number => !!x);
  if (teacherIds.length) {
    const [{ n }] = await sql<{ n: number }[]>`select count(distinct id)::int as n from employees where school_id = ${user.schoolId} and id in ${sql([...new Set(teacherIds)])}`;
    if (n !== new Set(teacherIds).size) return;
  }
  const addSubject = Number(form.get("add_subject"));
  if (addSubject && !(await sql`select 1 from subjects where id = ${addSubject} and school_id = ${user.schoolId}`).length) return;
  await sql`update sections set room = ${String(form.get("room") ?? "")}, capacity = ${Number(form.get("capacity")) || 35}, class_teacher_id = ${teacher} where id = ${sectionId}`;
  // subject allocations: fields like subj_<subjectId> = teacherId ('' removes teacher, 'remove' drops subject)
  for (const [k, v] of form.entries()) {
    if (!k.startsWith("subj_")) continue;
    const subjectId = Number(k.slice(5));
    if (v === "remove") await sql`delete from section_subjects where section_id = ${sectionId} and subject_id = ${subjectId}`;
    else await sql`update section_subjects set teacher_id = ${Number(v) || null} where section_id = ${sectionId} and subject_id = ${subjectId}`;
  }
  const add = Number(form.get("add_subject"));
  if (add) await sql`insert into section_subjects (section_id, subject_id, teacher_id) values (${sectionId}, ${add}, ${Number(form.get("add_teacher")) || null}) on conflict do nothing`;
  await audit(user, "academics.section_updated", "section", sectionId);
  revalidatePath(`/admin/academics/sections/${sectionId}`);
  redirect(`/admin/academics/sections/${sectionId}?saved=1`);
}

/** Promote every active student in a section to the same-named section of the next grade. */
export async function promoteSection(sectionId: number) {
  const user = await requireSchoolUser(["school_admin"]);
  const [cur] = await sql<{ grade_level: number; name: string; max_grade: number }[]>`
    select c.grade_level, se.name, (select max(grade_level) from classes where school_id = ${user.schoolId}) as max_grade
    from sections se join classes c on c.id = se.class_id where se.id = ${sectionId} and c.school_id = ${user.schoolId}`;
  if (!cur) return;
  let moved = 0;
  if (cur.grade_level >= cur.max_grade) {
    const r = await sql`update students set status = 'graduated' where section_id = ${sectionId} and status = 'active'`;
    moved = r.count;
  } else {
    const [target] = await sql<{ id: number }[]>`
      select se.id from sections se join classes c on c.id = se.class_id
      where c.school_id = ${user.schoolId} and c.grade_level = ${cur.grade_level + 1} order by (se.name = ${cur.name}) desc, se.name limit 1`;
    if (!target) redirect(`/admin/academics/sections/${sectionId}?error=target`);
    const r = await sql`update students set section_id = ${target.id} where section_id = ${sectionId} and status = 'active'`;
    moved = r.count;
  }
  await audit(user, "academics.section_promoted", "section", sectionId, { moved }, "warning");
  revalidatePath("/admin/academics");
  redirect(`/admin/academics/sections/${sectionId}?promoted=${moved}`);
}
