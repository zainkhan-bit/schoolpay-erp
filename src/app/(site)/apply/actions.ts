"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "@/lib/auth";
import { sql } from "@/lib/db";
import { typeMatches } from "@/lib/file-type";
import { limitByIp } from "@/lib/rate-limit";

const ALLOWED = ["application/pdf", "image/jpeg", "image/png"];
const MAX_FILE = 2 * 1024 * 1024;

const schema = z.object({
  school: z.string().trim().min(1),
  student_name: z.string().trim().min(3).max(80),
  gender: z.enum(["female", "male"]),
  date_of_birth: z.iso.date(),
  class_id: z.coerce.number().int().positive(),
  previous_school: z.string().trim().max(120).optional().default(""),
  guardian_name: z.string().trim().min(3).max(80),
  guardian_relationship: z.string().trim().min(3).max(30),
  guardian_contact: z.string().trim().min(6).max(80),
  address: z.string().trim().max(200).optional().default(""),
  needs_transport: z.string().optional(),
  consent: z.literal("on"),
  website: z.string().max(0).optional().default(""),
});

/** Public online admission form. Creates an application the school's admissions office reviews. */
export async function submitApplication(form: FormData) {
  const slug = String(form.get("school") ?? "");
  const back = `/apply?school=${encodeURIComponent(slug)}`;
  if (!(await limitByIp("apply", 10, 3600))) redirect(`${back}&error=rate#form`);
  const d = schema.safeParse(Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")));
  if (!d.success) redirect(`${back}&error=${String(d.error.issues[0]?.path[0] ?? "form")}#form`);
  const [school] = await sql<{ id: number }[]>`select id from schools where slug = ${slug} and status in ('active','trial')`;
  if (!school) redirect("/apply?error=school");
  const [cls] = await sql<{ id: number }[]>`select id from classes where id = ${d.data.class_id} and school_id = ${school.id}`;
  if (!cls) redirect(`${back}&error=class_id#form`);
  const age = (Date.now() - new Date(d.data.date_of_birth).getTime()) / (365.25 * 86400000);
  if (age < 3 || age > 20) redirect(`${back}&error=date_of_birth#form`);

  const files = form.getAll("documents").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > 3) redirect(`${back}&error=files#form`);
  for (const f of files) if (!ALLOWED.includes(f.type) || f.size > MAX_FILE) redirect(`${back}&error=files#form`);

  const contact = d.data.guardian_contact;
  const email = contact.includes("@") ? contact.toLowerCase() : "";
  const phone = email ? "" : contact;
  if (email && !z.email().safeParse(email).success) redirect(`${back}&error=guardian_contact#form`);
  if (!email && !/^\+?[0-9 \-]{10,16}$/.test(phone)) redirect(`${back}&error=guardian_contact#form`);

  const [{ recent }] = await sql<{ recent: number }[]>`
    select count(*)::int as recent from applications where school_id = ${school.id} and source = 'online'
      and (guardian_phone = ${phone || "-"} or guardian_email = ${email || "-"}) and submitted_at > now() - interval '1 day'`;
  if (recent >= 3) redirect(`${back}&error=rate#form`);

  const buffers = await Promise.all(files.map(async (f) => ({ name: f.name.slice(0, 120), mime: f.type, size: f.size, data: Buffer.from(await f.arrayBuffer()) })));
  if (buffers.some((b) => !typeMatches(b.data, b.mime))) redirect(`${back}&error=files#form`);
  const ref = await sql.begin(async (tx) => {
    const year = new Date().getFullYear();
    const [{ n }] = await tx<{ n: number }[]>`
      select coalesce(max(nullif(split_part(ref_no, '-', 3), '')::int), 0) + 1 as n from applications where school_id = ${school.id} and ref_no like ${`ADM-${year}-%`}`;
    const refNo = `ADM-${year}-${String(n).padStart(3, "0")}`;
    const [a] = await tx<{ id: number }[]>`
      insert into applications (school_id, ref_no, student_name, gender, date_of_birth, applying_class_id, previous_school, guardian_name, guardian_relationship,
        guardian_phone, guardian_email, address, needs_transport, status, source, notes)
      values (${school.id}, ${refNo}, ${d.data.student_name}, ${d.data.gender}, ${d.data.date_of_birth}, ${cls.id}, ${d.data.previous_school}, ${d.data.guardian_name},
        ${d.data.guardian_relationship}, ${phone}, ${email}, ${d.data.address}, ${d.data.needs_transport === "on"}, 'submitted', 'online',
        ${files.length ? `${files.length} document(s) uploaded online` : "No documents uploaded yet"})
      returning id`;
    for (const b of buffers) await tx`insert into application_files (application_id, name, mime, size, data) values (${a.id}, ${b.name}, ${b.mime}, ${b.size}, ${b.data})`;
    return refNo;
  });
  await sql`insert into notifications (user_id, title, body, link, category)
    select id, 'New admission application', ${`${d.data.student_name} applied online (${ref}).`}, ${`/admin/admissions/${ref}`}, 'admissions'
    from users where school_id = ${school.id} and role = 'school_admin' and status = 'active'`;
  await audit({ id: null, schoolId: school.id }, "admission.online_submitted", "application", ref, { files: files.length });
  redirect(`/apply?school=${encodeURIComponent(slug)}&sent=${ref}`);
}
