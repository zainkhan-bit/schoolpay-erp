"use server";

import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { hashToken } from "@/lib/auth";
import { asPublic, sql, withSchool } from "@/lib/db";
import { queueDirect } from "@/lib/delivery";
import { typeMatches } from "@/lib/file-type";
import { DOCUMENT_TYPES, MAX_DOCUMENT, MAX_TOGETHER } from "@/lib/upload-rules";
import { scanSoon } from "@/lib/uploads";
import { limitByIp } from "@/lib/rate-limit";

const ACCESS = "sp_application_access";
const PAGE = "/apply/status";

export async function requestApplicationAccess(form: FormData) {
  if (!(await asPublic(() => limitByIp("application-access", 8, 3600)))) redirect(`${PAGE}?sent=1`);
  const data = z.object({ school: z.string().trim().max(65), ref: z.string().trim().max(60),
    email: z.string().trim().toLowerCase().pipe(z.email()) }).safeParse(Object.fromEntries(form));
  if (!data.success) redirect(`${PAGE}?sent=1`);
  const [school] = await asPublic(() => sql<{ id: number }[]>`select id from schools where slug = ${data.data.school.toLowerCase()} and status in ('active','trial')`);
  if (school) await withSchool(school.id, () => sendAccessCode(data.data));
  redirect(`${PAGE}?sent=1`);
}

async function sendAccessCode(data: { school: string; ref: string; email: string }) {
  const [app] = await sql<{ id: number; school_id: number; guardian_email: string }[]>`
    select a.id, a.school_id, a.guardian_email from applications a join schools s on s.id = a.school_id
    where s.slug = ${data.school.toLowerCase()} and a.ref_no = ${data.ref.toUpperCase()}
      and lower(a.guardian_email) = ${data.email} and s.status in ('active','trial')`;
  if (app) {
    const code = randomBytes(16).toString("hex");
    await sql.begin(async (tx) => {
      await tx`delete from application_access_tokens where application_id = ${app.id} and expires_at <= now()`;
      await tx`insert into application_access_tokens (token_hash, application_id, expires_at)
        values (${hashToken(code)}, ${app.id}, now() + interval '30 minutes')`;
    });
    await queueDirect({ schoolId: app.school_id, channel: "email", category: "admissions", recipient: app.guardian_email,
      title: "School Pay application access", body: `Enter this code on the application status page within 30 minutes: ${code}`, link: PAGE });
  }
}

/** The school an access code belongs to, or 0. The code itself is the proof; everything after runs inside that school. */
const codeSchool = async (code: string) => (await asPublic(() => sql<{ id: number | null }[]>`select application_school(${hashToken(code)}) as id`))[0]?.id ?? 0;

export async function verifyApplicationAccess(form: FormData) {
  const code = String(form.get("code") ?? "").trim();
  if (!/^[a-f0-9]{32}$/.test(code) || !(await asPublic(() => limitByIp("application-verify", 20, 3600)))) redirect(`${PAGE}?error=code`);
  const session = randomBytes(32).toString("hex");
  const school = await codeSchool(code);
  const exchanged = school && await withSchool(school, () => sql.begin(async (tx) => {
    const [row] = await tx<{ application_id: number }[]>`update application_access_tokens set used_at = now()
      where token_hash = ${hashToken(code)} and used_at is null and expires_at > now() returning application_id`;
    if (!row) return false;
    await tx`insert into application_access_tokens (token_hash, application_id, expires_at)
      values (${hashToken(session)}, ${row.application_id}, now() + interval '30 minutes')`;
    return true;
  }));
  if (!exchanged) redirect(`${PAGE}?error=code`);
  (await cookies()).set(ACCESS, session, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: PAGE, maxAge: 1800 });
  redirect(PAGE);
}

export async function submitApplicationCorrections(form: FormData) {
  const token = (await cookies()).get(ACCESS)?.value;
  if (!token || !(await asPublic(() => limitByIp("application-corrections", 8, 3600)))) redirect(`${PAGE}?error=code`);
  const files = form.getAll("documents").filter((f): f is File => f instanceof File && f.size > 0);
  const note = String(form.get("note") ?? "").trim();
  if (note.length > 500 || (!note && !files.length) || files.length > 3 ||
    files.reduce((n, f) => n + f.size, 0) > MAX_TOGETHER || files.some((f) => f.size > MAX_DOCUMENT || !DOCUMENT_TYPES.includes(f.type))) redirect(`${PAGE}?error=files`);
  const documents = await Promise.all(files.map(async (f) => ({ name: f.name.slice(0, 120), mime: f.type, size: f.size, data: Buffer.from(await f.arrayBuffer()) })));
  if (documents.some((file) => !typeMatches(file.data, file.mime))) redirect(`${PAGE}?error=files`);
  const school = await codeSchool(token);
  const changed = school && await withSchool(school, () => sql.begin(async (tx) => {
    const [app] = await tx<{ id: number; school_id: number; ref_no: string }[]>`
      update applications a set status = 'under_review',
        notes = left(concat_ws(E'\\n', nullif(a.notes, ''), ${`Applicant response: ${note || "Replacement documents submitted"}`}::text), 5000)
      from application_access_tokens k
      where k.token_hash = ${hashToken(token)} and k.used_at is null and k.expires_at > now()
        and a.id = k.application_id and a.status = 'changes_requested'
        and exists (select 1 from schools where id = a.school_id and status in ('active','trial'))
      returning a.id, a.school_id, a.ref_no`;
    if (!app) return false;
    for (const file of documents) await tx`insert into application_files ${tx({ application_id: app.id, ...file })}`;
    await tx`update application_checks set done = false, result = 'Pending' where application_id = ${app.id}`;
    await tx`insert into notifications (user_id, title, body, link, category)
      select id, 'Admission response received', ${app.ref_no}, ${`/admin/admissions/${app.ref_no}`}, 'admissions'
      from users where school_id = ${app.school_id} and role = 'school_admin' and status = 'active'`;
    return true;
  }));
  if (changed && documents.length) scanSoon();
  redirect(`${PAGE}?${changed ? "updated=1" : "error=closed"}`);
}
