"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { parseIds } from "@/lib/ids";
import { rateLimit } from "@/lib/rate-limit";

export type StudentFormState = { error?: string; fieldErrors?: Record<string, string[]> } | undefined;

const schema = z.object({
  full_name: z.string().trim().min(3, "Enter the student's full name."),
  gender: z.enum(["female", "male"]),
  date_of_birth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date of birth."),
  section_id: z.coerce.number().int().positive("Choose a class and section."),
  blood_group: z.string().trim().max(4).optional().default(""),
  address: z.string().trim().max(200).optional().default(""),
  status: z.enum(["active", "inactive", "transferred", "graduated"]).optional().default("active"),
  guardian_name: z.string().trim().min(3, "Enter the guardian's name."),
  guardian_relationship: z.string().trim().min(3),
  guardian_phone: z.string().trim().regex(/^\+?[0-9 \-]{10,16}$/, "Enter a phone number like +92 300 1234567."),
  guardian_email: z.union([z.literal(""), z.string().trim().email("Enter a valid email or leave it blank.")]).optional().default(""),
  guardian_cnic: z.union([z.literal(""), z.string().trim().regex(/^\d{5}-\d{7}-\d$/, "Use the format 35202-1234567-1.")]).optional().default(""),
});

async function nextAdmissionNo(schoolId: number) {
  const [r] = await sql<{ n: number }[]>`
    select coalesce(max(nullif(regexp_replace(admission_no, '\\D', '', 'g'), '')::int), 1000) + 1 as n from students where school_id = ${schoolId}`;
  return `ADM-${r.n}`;
}

export async function saveStudent(studentId: number | null, _: StudentFormState, form: FormData): Promise<StudentFormState> {
  const user = await requireSchoolUser(["school_admin"]);
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  const d = parsed.data;
  const [sec] = await sql`select se.id from sections se join classes c on c.id = se.class_id where se.id = ${d.section_id} and c.school_id = ${user.schoolId}`;
  if (!sec) return { fieldErrors: { section_id: ["Choose a valid section."] } };

  let id = studentId;
  await sql.begin(async (tx) => {
    if (id) {
      const [existing] = await tx<{ guardian_id: number | null }[]>`select guardian_id from students where id = ${id} and school_id = ${user.schoolId} and retention_applied_at is null for update`;
      if (!existing) redirect(`/admin/students/${id}`);
      if (existing.guardian_id) {
        await tx`update guardians set name = ${d.guardian_name}, relationship = ${d.guardian_relationship}, phone = ${d.guardian_phone}, email = ${d.guardian_email}, cnic = ${d.guardian_cnic} where id = ${existing.guardian_id}`;
      }
      await tx`
        update students set full_name = ${d.full_name}, gender = ${d.gender}, date_of_birth = ${d.date_of_birth}, section_id = ${d.section_id},
          blood_group = ${d.blood_group}, address = ${d.address}, status = ${d.status}
        where id = ${id} and school_id = ${user.schoolId}`;
    } else {
      // reuse an existing guardian with the same phone (sibling)
      const [g] = await tx<{ id: number }[]>`select id from guardians where school_id = ${user.schoolId} and replace(phone, ' ', '') = ${d.guardian_phone.replace(/ /g, "")} limit 1`;
      const guardianId =
        g?.id ??
        (
          await tx<{ id: number }[]>`
            insert into guardians (school_id, name, relationship, phone, email, cnic, address)
            values (${user.schoolId}, ${d.guardian_name}, ${d.guardian_relationship}, ${d.guardian_phone}, ${d.guardian_email}, ${d.guardian_cnic}, ${d.address})
            returning id`
        )[0].id;
      const admissionNo = await nextAdmissionNo(user.schoolId);
      const [{ roll }] = await tx<{ roll: number }[]>`select coalesce(max(roll_no), 0) + 1 as roll from students where section_id = ${d.section_id}`;
      const [row] = await tx<{ id: number }[]>`
        insert into students (school_id, admission_no, roll_no, full_name, gender, date_of_birth, section_id, guardian_id, blood_group, address, status)
        values (${user.schoolId}, ${admissionNo}, ${roll}, ${d.full_name}, ${d.gender}, ${d.date_of_birth}, ${d.section_id}, ${guardianId}, ${d.blood_group}, ${d.address}, 'active')
        returning id`;
      id = row.id;
    }
  });
  await audit(user, studentId ? "student.update" : "student.create", "student", id!, { name: d.full_name });
  revalidatePath("/admin/students");
  redirect(`/admin/students/${id}?saved=1`);
}

export type ImportState = { error?: string; preview?: { line: number; name: string; section: string; ok: boolean; problem?: string }[]; imported?: number } | undefined;

/**
 * CSV import: full_name,gender,date_of_birth(YYYY-MM-DD),class_section(e.g. 6A),guardian_name,guardian_phone
 * First submit validates and previews; submitting with confirm=1 imports valid rows.
 */
export async function importStudents(_: ImportState, form: FormData): Promise<ImportState> {
  const user = await requireSchoolUser(["school_admin"]);
  const text = String(form.get("csv") ?? "").trim();
  if (!text) return { error: "Paste CSV rows or choose a file first." };
  const sections = await sql<{ id: number; label: string }[]>`
    select se.id, c.grade_level || se.name as label from sections se join classes c on c.id = se.class_id where c.school_id = ${user.schoolId}`;
  const byLabel = new Map(sections.map((s) => [s.label.toUpperCase(), s.id]));
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const start = /full_name/i.test(lines[0] ?? "") ? 1 : 0;
  const preview: NonNullable<ImportState>["preview"] = [];
  const valid: { name: string; gender: string; dob: string; section: number; gname: string; gphone: string }[] = [];
  lines.slice(start, start + 500).forEach((line, i) => {
    const [name = "", gender = "", dob = "", section = "", gname = "", gphone = ""] = line.split(",").map((x) => x.trim());
    const sectionId = byLabel.get(section.replace(/^grade\s*/i, "").toUpperCase());
    let problem: string | undefined;
    if (name.length < 3) problem = "Name is missing";
    else if (!["female", "male"].includes(gender.toLowerCase())) problem = "Gender must be female or male";
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) problem = "Date of birth must be YYYY-MM-DD";
    else if (!sectionId) problem = `Unknown section "${section}"`;
    else if (gname.length < 3 || gphone.replace(/\D/g, "").length < 10) problem = "Guardian name and phone are required";
    preview.push({ line: start + i + 1, name: name || "—", section, ok: !problem, problem });
    if (!problem) valid.push({ name, gender: gender.toLowerCase(), dob, section: sectionId!, gname, gphone });
  });
  if (form.get("confirm") !== "1") return { preview };
  let imported = 0;
  for (const v of valid) {
    const fd = new FormData();
    Object.entries({ full_name: v.name, gender: v.gender, date_of_birth: v.dob, section_id: String(v.section), guardian_name: v.gname, guardian_relationship: "Father", guardian_phone: v.gphone }).forEach(([k, val]) => fd.set(k, val));
    const [g] = await sql<{ id: number }[]>`select id from guardians where school_id = ${user.schoolId} and replace(phone, ' ', '') = ${v.gphone.replace(/ /g, "")} limit 1`;
    const guardianId = g?.id ?? (await sql<{ id: number }[]>`insert into guardians (school_id, name, phone) values (${user.schoolId}, ${v.gname}, ${v.gphone}) returning id`)[0].id;
    const adm = await nextAdmissionNo(user.schoolId);
    await sql`
      insert into students (school_id, admission_no, roll_no, full_name, gender, date_of_birth, section_id, guardian_id)
      values (${user.schoolId}, ${adm}, (select coalesce(max(roll_no), 0) + 1 from students where section_id = ${v.section}), ${v.name}, ${v.gender}, ${v.dob}, ${v.section}, ${guardianId})`;
    imported++;
  }
  await audit(user, "student.bulk_import", "student", "", { imported, rejected: preview.length - imported });
  revalidatePath("/admin/students");
  return { preview, imported };
}

export type BulkMessageState = { ok?: string; error?: string } | undefined;

/** Bulk action: send one message to the guardians of the selected students (each family once). */
export async function messageGuardians(_: BulkMessageState, form: FormData): Promise<BulkMessageState> {
  const user = await requireSchoolUser(["school_admin"]);
  const ids = parseIds(form.getAll("ids"));
  const subject = String(form.get("subject") ?? "").trim().slice(0, 120);
  const body = String(form.get("body") ?? "").trim();
  if (!ids.length) return { error: "Select at least one student." };
  if (body.length < 2 || body.length > 2000) return { error: "Write a message (up to 2,000 characters)." };
  if (!(await rateLimit(`bulk-message:${user.id}`, 10, 600))) return { error: "You have sent several bulk messages in a short time. Please wait a few minutes." };
  const to = await sql<{ user_id: number }[]>`
    select distinct g.user_id from students s join guardians g on g.id = s.guardian_id
    where s.school_id = ${user.schoolId} and s.id = any(${ids}::int[]) and g.user_id is not null`;
  if (!to.length) return { error: "None of the selected students has a guardian with a parent account yet." };
  const rows = to.map((t) => ({ school_id: user.schoolId, sender_id: user.id, recipient_id: t.user_id, subject, body }));
  await sql`insert into messages ${sql(rows, "school_id", "sender_id", "recipient_id", "subject", "body")}`;
  const notes = to.map((t) => ({ user_id: t.user_id, title: `New message from ${user.name}`, body: body.slice(0, 140), link: `/inbox?with=${user.id}` }));
  await sql`insert into notifications ${sql(notes, "user_id", "title", "body", "link")}`;
  await audit(user, "student.bulk_message", "student", "", { students: ids.length, families: to.length });
  revalidatePath("/inbox");
  const [{ without }] = await sql<{ without: number }[]>`
    select count(distinct s.guardian_id)::int as without from students s join guardians g on g.id = s.guardian_id
    where s.school_id = ${user.schoolId} and s.id = any(${ids}::int[]) and g.user_id is null`;
  return { ok: `Sent to ${to.length} ${to.length === 1 ? "family" : "families"}.${without ? ` ${without} ${without === 1 ? "family has" : "families have"} no parent account yet, so use Notifications to reach them by SMS.` : ""}` };
}
