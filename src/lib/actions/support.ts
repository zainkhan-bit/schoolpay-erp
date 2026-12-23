"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireUser } from "@/lib/auth";
import { typeMatches } from "../file-type";
import { DOCUMENT_TYPES, MAX_DOCUMENT } from "../upload-rules";
import { storageFull } from "../subscription";
import { scanSoon } from "../uploads";
import { sql } from "@/lib/db";
import { COMPLAINT_CATEGORIES, TICKET_CATEGORIES } from "@/lib/support-categories";


/** Tickets a user may see: their own, or every ticket in their school for school admins, or all for super admins. */
async function ticketFor(id: number) {
  const user = await requireUser();
  const [t] = await sql<{ id: number; school_id: number; user_id: number; status: string; subject: string }[]>`
    select id, school_id, user_id, status, subject from support_tickets where id = ${id}
      and (${user.role === "super_admin"} or user_id = ${user.id} or (${user.role === "school_admin"} and school_id = ${user.schoolId ?? 0}))`;
  if (!t) redirect("/support?error=missing");
  return { user, t };
}

async function readAttachment(form: FormData) {
  const f = form.get("attachment");
  if (!(f instanceof File) || f.size === 0) return undefined;
  if (f.size > MAX_DOCUMENT || !DOCUMENT_TYPES.includes(f.type)) return null;
  const data = Buffer.from(await f.arrayBuffer());
  return typeMatches(data, f.type) ? { name: f.name.slice(0, 120), data } : null;
}

/** A school whose plan has no space left can still write to support, only without a file. */
const noSpace = async (user: { role: string; schoolId: number | null }, att: { data: Buffer } | undefined) =>
  Boolean(att && user.schoolId && !["parent", "student"].includes(user.role) && (await storageFull(user.schoolId, att.data.length)));

export async function createTicket(form: FormData) {
  const user = await requireUser();
  if (!user.schoolId) redirect("/support");
  const d = z.object({
    category: z.enum(Object.keys(TICKET_CATEGORIES) as [keyof typeof TICKET_CATEGORIES]),
    subject: z.string().trim().min(5).max(120),
    body: z.string().trim().min(15).max(4000),
    priority: z.enum(["low", "normal", "high"]).default("normal"),
  }).safeParse(Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")));
  if (!d.success) redirect(`/support/new?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  if (/password\s*[:=]|\b\d{5}-\d{7}-\d\b/i.test(d.data.body)) redirect("/support/new?error=sensitive");
  const att = await readAttachment(form);
  if (att === null) redirect("/support/new?error=attachment");
  if (await noSpace(user, att)) redirect("/support/new?error=storage");
  const [{ recent }] = await sql<{ recent: number }[]>`select count(*)::int as recent from support_tickets where user_id = ${user.id} and created_at > now() - interval '1 hour'`;
  if (recent >= 5) redirect("/support/new?error=rate");
  const t = await sql.begin(async (tx) => {
    const [ticket] = await tx<{ id: number }[]>`insert into support_tickets (school_id, user_id, subject, body, priority, status, category)
    values (${user.schoolId}, ${user.id}, ${d.data.subject}, ${d.data.body}, ${d.data.priority}, 'open', ${d.data.category}) returning id`;
    if (att) await tx`insert into support_attachments (ticket_id, name, data) values (${ticket.id}, ${att.name}, ${att.data})`;
    return ticket;
  });
  if (att) scanSoon();
  await sql`select notify_platform('New support ticket', ${`${user.schoolName ?? "A school"}: ${d.data.subject}`}, ${`/support/${t.id}`})`;
  await audit(user, "ticket.created", "support_ticket", t.id, { category: d.data.category, priority: d.data.priority });
  redirect(`/support/${t.id}?created=1`);
}

export async function replyTicket(id: number, form: FormData) {
  const { user, t } = await ticketFor(id);
  const body = String(form.get("body") ?? "").trim();
  if (body.length < 2 || body.length > 4000) redirect(`/support/${id}?error=body#reply`);
  const att = await readAttachment(form);
  if (att === null) redirect(`/support/${id}?error=attachment#reply`);
  if (await noSpace(user, att)) redirect(`/support/${id}?error=storage#reply`);
  await sql.begin(async (tx) => {
    const [reply] = await tx<{ id: number }[]>`insert into support_replies (ticket_id, user_id, body, attachment_name)
      values (${id}, ${user.id}, ${body}, ${att?.name ?? ""}) returning id`;
    if (att) await tx`insert into support_attachments (ticket_id, reply_id, name, data) values (${id}, ${reply.id}, ${att.name}, ${att.data})`;
    const next = user.role === "super_admin" ? "pending" : t.status === "resolved" || t.status === "closed" ? t.status : "open";
    await tx`update support_tickets set status = ${next}, updated_at = now() where id = ${id}`;
  });
  if (att) scanSoon();
  const notify = user.role === "super_admin" ? t.user_id : null;
  if (notify) await sql`insert into notifications (user_id, title, body, link) values (${notify}, 'Support replied', ${t.subject}, ${`/support/${id}`})`;
  await audit(user, "ticket.replied", "support_ticket", id);
  revalidatePath(`/support/${id}`);
  redirect(`/support/${id}?replied=1#reply`);
}

export async function setTicketStatus(id: number, status: "open" | "resolved" | "closed") {
  const { user, t } = await ticketFor(id);
  if (status === "open" && t.status === "closed" && user.role !== "super_admin") redirect(`/support/${id}?error=closed`);
  await sql`update support_tickets set status = ${status}, updated_at = now() where id = ${id}`;
  await audit(user, `ticket.${status === "open" ? "reopened" : status}`, "support_ticket", id);
  redirect(`/support/${id}?${status}=1${status !== "open" && t.user_id === user.id ? "#feedback" : ""}`);
}

export async function rateTicket(id: number, form: FormData) {
  const { user, t } = await ticketFor(id);
  if (t.user_id !== user.id) redirect(`/support/${id}`);
  const d = z.object({ rating: z.coerce.number().int().min(1).max(5), feedback: z.string().trim().max(1000).optional().default("") }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/support/${id}?error=rating#feedback`);
  await sql`update support_tickets set rating = ${d.data.rating}, feedback = ${d.data.feedback} where id = ${id}`;
  await audit(user, "ticket.feedback", "support_ticket", id, { rating: d.data.rating });
  redirect(`/support/${id}?thanks=1`);
}

// ── Complaints ─────────────────────────────────────────────────────────
export async function raiseComplaint(form: FormData) {
  const user = await requireUser();
  if (!user.schoolId || user.role === "super_admin") redirect("/complaints");
  const d = z.object({ category: z.enum(COMPLAINT_CATEGORIES), subject: z.string().trim().min(5).max(120), body: z.string().trim().min(15).max(3000) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/complaints?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const kind = user.role === "student" ? "student" : user.role === "parent" ? "parent" : "teacher";
  const [c] = await sql<{ id: number }[]>`insert into complaints (school_id, kind, category, subject, body, raised_by) values (${user.schoolId}, ${kind}, ${d.data.category}, ${d.data.subject}, ${d.data.body}, ${user.id}) returning id`;
  await sql`insert into notifications (user_id, title, body, link)
    select u.id, 'New complaint', ${d.data.subject}, '/admin/complaints' from users u where u.school_id = ${user.schoolId} and u.status = 'active' and u.role = 'school_admin'
    union all select u.id, 'New complaint', ${d.data.subject}, '/coordinator/complaints' from users u join coordinator_grants g on g.user_id = u.id where u.school_id = ${user.schoolId} and g.students`;
  await audit(user, "complaint.raised", "complaint", c.id, { kind, category: d.data.category });
  redirect(`/complaints?raised=${c.id}`);
}

export async function updateComplaint(id: number, form: FormData) {
  const user = await requireUser(["school_admin", "coordinator"]);
  const base = user.role === "coordinator" ? "/coordinator/complaints" : "/admin/complaints";
  if (user.role === "coordinator") {
    const [g] = await sql`select 1 from coordinator_grants where user_id = ${user.id} and (students or staff)`;
    if (!g) redirect("/forbidden");
  }
  const d = z.object({ status: z.enum(["open", "in_review", "resolved"]), resolution: z.string().trim().max(1000).optional().default("") }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`${base}?open=${id}&error=status`);
  if (d.data.status === "resolved" && d.data.resolution.length < 5) redirect(`${base}?open=${id}&error=resolution`);
  const [c] = await sql<{ raised_by: number | null; subject: string }[]>`
    update complaints set status = ${d.data.status}, resolution = ${d.data.resolution}, assigned_to = coalesce(assigned_to, ${user.id}),
      resolved_at = case when ${d.data.status} = 'resolved' then now() else null end
    where id = ${id} and school_id = ${user.schoolId ?? 0} returning raised_by, subject`;
  if (!c) redirect(`${base}?error=missing`);
  if (c.raised_by) await sql`insert into notifications (user_id, title, body, link) values (${c.raised_by}, ${`Complaint ${d.data.status.replace("_", " ")}`}, ${c.subject}, '/complaints')`;
  await audit(user, "complaint.updated", "complaint", id, { status: d.data.status });
  redirect(`${base}?open=${id}&saved=1`);
}
