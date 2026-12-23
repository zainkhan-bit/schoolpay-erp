"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { DOC_KINDS, issueDocument } from "@/lib/documents";
import { date, longDate } from "@/lib/format";
import { findStudentByAdmission } from "@/lib/queries/documents";
import { safePath } from "@/lib/safe-path";

const qs = (form: FormData) => new URLSearchParams([...form.entries()].filter(([k]) => !k.startsWith("$")).map(([k, v]) => [k, String(v)]));

/** Completion / leaving / bonafide style certificate for one student. */
export async function issueCertificate(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const kind = String(form.get("kind"));
  const student = await findStudentByAdmission(user.schoolId, String(form.get("student") ?? ""));
  if (!student || !["completion_certificate", "leaving_certificate"].includes(kind)) redirect(`/admin/documents/certificate?${qs(form)}&error=1`);
  const data: Record<string, string> = { academic_year: String(form.get("academic_year") ?? "") };
  const signatory = String(form.get("signatory") ?? "");
  if (signatory) data.signatory = signatory;
  const doc = await issueDocument({ schoolId: user.schoolId, userId: user.id, kind, studentId: student.id, title: `${DOC_KINDS[kind]} · ${student.full_name}`, data });
  await audit(user, "document.issued", "document", doc.id, { kind });
  revalidatePath("/admin/documents");
  redirect(`/documents/${doc.serial_no}?new=1`);
}

export async function issueCharacter(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const student = await findStudentByAdmission(user.schoolId, String(form.get("student") ?? ""));
  const conduct = String(form.get("conduct") ?? "");
  if (!student || !conduct) redirect(`/admin/documents/character?${qs(form)}&error=1`);
  const data = {
    enrollment_period: String(form.get("enrollment_period") ?? ""), conduct, remarks: String(form.get("remarks") ?? ""),
    issue_date: form.get("issue_date") ? longDate(String(form.get("issue_date"))) : "",
  };
  const draft = form.get("draft") === "1";
  const doc = await issueDocument({ schoolId: user.schoolId, userId: user.id, kind: "character_certificate", studentId: student.id, title: `Character certificate · ${student.full_name}`, data });
  if (draft) await sql`update documents set status = 'draft' where id = ${doc.id}`;
  await audit(user, draft ? "document.drafted" : "document.issued", "document", doc.id, { kind: "character_certificate" });
  revalidatePath("/admin/documents");
  redirect(draft ? "/admin/documents?drafted=1" : `/documents/${doc.serial_no}?new=1`);
}

/** One card per student: a single admission number or every active student in a section. */
export async function generateIdCards(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const sectionId = Number(form.get("section_id"));
  const expiry = String(form.get("expiry") ?? "");
  let ids: { id: number; full_name: string }[] = [];
  if (sectionId) ids = await sql<{ id: number; full_name: string }[]>`select s.id, s.full_name from students s join sections se on se.id = s.section_id join classes c on c.id = se.class_id where s.section_id = ${sectionId} and c.school_id = ${user.schoolId} and s.status = 'active' order by s.full_name`;
  else { const s = await findStudentByAdmission(user.schoolId, String(form.get("student") ?? "")); if (s) ids = [s]; }
  if (!ids.length) redirect(`/admin/documents/id-cards?${qs(form)}&error=1`);
  const data = { expiry: expiry ? date(expiry) : "", layout: String(form.get("layout") ?? "landscape") };
  const serials: string[] = [];
  for (const s of ids) serials.push((await issueDocument({ schoolId: user.schoolId, userId: user.id, kind: "id_card", studentId: s.id, title: `Student ID card · ${s.full_name}`, data })).serial_no);
  await audit(user, "document.id_cards_generated", "section", sectionId || ids[0].id, { count: ids.length });
  revalidatePath("/admin/documents");
  redirect(ids.length === 1 ? `/documents/${serials[0]}?new=1` : `/admin/documents/id-cards/print?serials=${serials.join(",")}`);
}

export async function approveDocument(id: number) {
  const user = await requireSchoolUser(["school_admin"]);
  const approved = await sql`update documents set status = 'issued', issued_at = now(), issued_by = ${user.id} where id = ${id} and school_id = ${user.schoolId} and status = 'draft' returning id`;
  if (!approved.length) redirect("/admin/documents");
  const [d] = await sql<{ user_id: number | null; title: string; serial_no: string }[]>`
    select coalesce(g.user_id, s.user_id) as user_id, d.title, d.serial_no from documents d left join students s on s.id = d.student_id left join guardians g on g.id = s.guardian_id where d.id = ${id} and d.school_id = ${user.schoolId}`;
  if (d?.user_id) await sql`insert into notifications (user_id, title, body, link) values (${d.user_id}, 'Document ready', ${`${d.title} has been issued.`}, ${`/documents/${d.serial_no}`})`;
  await audit(user, "document.approved", "document", id);
  revalidatePath("/admin/documents");
  redirect("/admin/documents?approved=1");
}

export async function revokeDocument(id: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const reason = String(form.get("reason") ?? "").trim();
  const back = safePath(form.get("back"), "/admin/documents/history");
  if (reason.length < 4) redirect(`${back}${back.includes("?") ? "&" : "?"}revoke=${id}&error=reason`);
  await sql`update documents set status = 'revoked', data = data || ${sql.json({ revoke_reason: reason, revoked_at: new Date().toISOString() })} where id = ${id} and school_id = ${user.schoolId} and status <> 'revoked'`;
  await audit(user, "document.revoked", "document", id, { reason }, "warning");
  revalidatePath("/admin/documents");
  redirect(`${back.replace(/[?&]revoke=\d+/, "")}${back.includes("?") ? "&" : "?"}revoked=1`);
}

export async function saveTemplate(kind: string, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const body = String(form.get("body") ?? "");
  const signatories = String(form.get("signatories") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const color = String(form.get("color") ?? "");
  await sql`
    insert into document_templates (school_id, kind, name, body, settings) values (${user.schoolId}, ${kind}, ${DOC_KINDS[kind] ?? kind}, ${body}, ${sql.json({ signatories, ...(color ? { color } : {}) })})
    on conflict (school_id, kind) do update set body = excluded.body, settings = document_templates.settings || excluded.settings, updated_at = now()`;
  await audit(user, "document.template_saved", "document_template", kind);
  redirect(`/admin/documents/templates?kind=${kind}&saved=1`);
}
