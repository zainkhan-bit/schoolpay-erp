"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { canViewStudent } from "../access";
import { audit, requireSchoolUser } from "../auth";
import { demoCheckoutEnabled, OPEN_INVOICE_STATUSES, payableInvoice } from "../fees-core";
import { sql } from "../db";
import { pkr, todayISO } from "../format";

// ── Leave ───────────────────────────────────────────────────────────────
export async function requestLeave(studentId: number, form: FormData) {
  const user = await requireSchoolUser(["parent"]);
  if (!(await canViewStudent(user, studentId))) redirect("/parent");
  const back = `/parent/attendance?child=${studentId}`;
  const d = z.object({ from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().trim().min(5).max(300) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`${back}&error=${String(d.error.issues[0]?.path[0] ?? "form")}#leave`);
  if (d.data.to_date < d.data.from_date) redirect(`${back}&error=range#leave`);
  if (d.data.from_date < new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)) redirect(`${back}&error=past#leave`);
  const [l] = await sql<{ id: number }[]>`insert into student_leave (school_id, student_id, from_date, to_date, reason, requested_by) values (${user.schoolId}, ${studentId}, ${d.data.from_date}, ${d.data.to_date}, ${d.data.reason}, ${user.id}) returning id`;
  await sql`insert into notifications (user_id, title, body, link)
    select e.user_id, 'Leave request', (select full_name from students where id = ${studentId}) || ': ' || ${d.data.from_date} || ' to ' || ${d.data.to_date}, '/teacher/attendance'
    from students s join sections se on se.id = s.section_id join employees e on e.id = se.class_teacher_id where s.id = ${studentId} and e.user_id is not null`;
  await audit(user, "leave.requested", "student", studentId, { id: l.id });
  redirect(`${back}&requested=1#leave`);
}

export async function decideLeave(id: number, decision: "approved" | "rejected") {
  const user = await requireSchoolUser(["teacher", "school_admin"]);
  const [l] = await sql<{ student_id: number; from_date: string; to_date: string; requested_by: number | null; section_id: number | null }[]>`
    select l.student_id, l.from_date::text, l.to_date::text, l.requested_by, s.section_id from student_leave l join students s on s.id = l.student_id where l.id = ${id} and l.school_id = ${user.schoolId} and l.status = 'pending'`;
  if (!l) redirect("/teacher/attendance");
  if (user.role === "teacher") {
    const [ok] = await sql`select 1 from sections se join employees e on e.id = se.class_teacher_id where se.id = ${l.section_id} and e.user_id = ${user.id}`;
    if (!ok) redirect("/teacher/attendance?error=leave");
  }
  await sql`update student_leave set status = ${decision}, decided_by = ${user.id} where id = ${id}`;
  if (decision === "approved") {
    await sql`insert into attendance (school_id, student_id, on_date, status, source, note, marked_by)
      select ${user.schoolId}, ${l.student_id}, d::date, 'leave', 'manual', 'Approved leave', ${user.id}
      from generate_series(${l.from_date}::date, ${l.to_date}::date, interval '1 day') d where extract(isodow from d) < 7
      on conflict (student_id, on_date) do update set status = 'leave', note = 'Approved leave'`;
  }
  if (l.requested_by) await sql`insert into notifications (user_id, title, body, link) values (${l.requested_by}, ${`Leave ${decision}`}, ${`${l.from_date} to ${l.to_date}`}, '/parent/attendance')`;
  await audit(user, `leave.${decision}`, "student", l.student_id, { id });
  redirect(`/teacher/attendance?leave=${decision}`);
}

// ── Online checkout ─────────────────────────────────────────────────────
async function invoiceFor(userId: number, schoolId: number, invoiceNo: string) {
  const [inv] = await sql<{ id: number; student_id: number; balance: number; guardian_user: number | null; student_user: number | null }[]>`
    select i.id, i.student_id, (i.amount - i.discount + i.fine - i.paid)::float as balance, g.user_id as guardian_user, s.user_id as student_user
    from invoices i join students s on s.id = i.student_id left join guardians g on g.id = s.guardian_id
    where i.invoice_no = ${invoiceNo} and i.school_id = ${schoolId} and i.status in ${sql(OPEN_INVOICE_STATUSES)}`;
  if (!inv || (inv.guardian_user !== userId && inv.student_user !== userId)) return null;
  return inv;
}

export async function startCheckout(invoiceNo: string, form: FormData) {
  const user = await requireSchoolUser(["parent"]);
  const back = `/parent/fees/pay/${invoiceNo}`;
  if (!demoCheckoutEnabled()) redirect(`${back}?error=unavailable`);
  const inv = await invoiceFor(user.id, user.schoolId, invoiceNo);
  if (!inv || inv.balance <= 0) redirect("/parent/fees?error=invoice");
  const amount = Number(form.get("amount"));
  const gateway = String(form.get("gateway") ?? "");
  if (!Number.isFinite(amount) || amount < Math.min(500, inv.balance) || amount > inv.balance + 0.001) redirect(`${back}?error=amount`);
  const [g] = await sql`select 1 from payment_gateways where school_id = ${user.schoolId} and provider = ${gateway} and enabled and status = 'connected'`;
  if (!g) redirect(`${back}?error=gateway`);
  const id = `pi_${randomBytes(12).toString("hex")}`;
  await sql`insert into payment_intents (id, school_id, invoice_id, amount, gateway, created_by) values (${id}, ${user.schoolId}, ${inv.id}, ${amount}, ${gateway}, ${user.id})`;
  await audit(user, "checkout.started", "invoice", invoiceNo, { amount, gateway });
  redirect(`/parent/fees/pay/${invoiceNo}/provider?intent=${id}`);
}

/** The provider's hosted page posts back here. In production this is confirmed by the provider's signed webhook. */
export async function completeCheckout(intentId: string, outcome: "succeeded" | "failed" | "cancelled") {
  const user = await requireSchoolUser(["parent"]);
  if (!demoCheckoutEnabled()) redirect("/parent/fees?error=unavailable");
  const [pi] = await sql<{ invoice_id: number; amount: number; gateway: string; status: string; invoice_no: string; student_id: number }[]>`
    select p.invoice_id, p.amount::float, p.gateway, p.status, i.invoice_no, i.student_id from payment_intents p join invoices i on i.id = p.invoice_id
    where p.id = ${intentId} and p.created_by = ${user.id} and p.created_at > now() - interval '30 minutes'`;
  if (!pi || pi.status !== "created") redirect("/parent/fees?error=session");
  if (outcome !== "succeeded") {
    const [changed] = await sql`update payment_intents set status = ${outcome} where id = ${intentId} and status = 'created' returning id`;
    if (!changed) redirect("/parent/fees?error=session");
    await audit(user, `checkout.${outcome}`, "invoice", pi.invoice_no, {}, outcome === "failed" ? "warning" : "info");
    redirect(`/parent/fees/pay/${pi.invoice_no}?${outcome}=1`);
  }
  const receipt = await sql.begin(async (tx) => {
    const [intent] = await tx`select id from payment_intents where id = ${intentId} and school_id = ${user.schoolId} and status = 'created' for update`;
    if (!intent) return null;
    const [inv] = await tx<{ balance: number; status: string }[]>`select (amount - discount + fine - paid)::float as balance, status from invoices where id = ${pi.invoice_id} and school_id = ${user.schoolId} for update`;
    if (!inv || !payableInvoice(inv) || pi.amount > inv.balance) return null;
    const amount = pi.amount;
    const [{ n }] = await tx<{ n: number }[]>`select nextval('receipt_no_seq')::int as n`;
    const receiptNo = `RCPT-${String(n).padStart(6, "0")}`;
    const ref = `TXN${Date.now().toString().slice(-9)}`;
    const [p] = await tx<{ id: number }[]>`insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method, reference, status, gateway, received_by)
      values (${user.schoolId}, ${pi.invoice_id}, ${pi.student_id}, ${receiptNo}, ${amount}, 'online', ${ref}, 'completed', ${pi.gateway}, null) returning id`;
    await tx`update invoices set paid = paid + ${amount}, status = case when paid + ${amount} >= amount - discount + fine then 'paid' else 'partial' end where id = ${pi.invoice_id}`;
    await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id) values (${user.schoolId}, current_date, ${`Online receipt ${receiptNo} (${pi.gateway})`}, 'in', ${amount}, 'bank', 'payment', ${p.id})`;
    await tx`update payment_intents set status = 'succeeded', payment_id = ${p.id} where id = ${intentId}`;
    await tx`insert into notifications (user_id, title, body, link) values (${user.id}, 'Payment received', ${`${pkr(amount)} received. Receipt ${receiptNo}`}, ${`/receipts/${receiptNo}`})`;
    return receiptNo;
  });
  if (!receipt) redirect("/parent/fees?error=paid");
  await audit(user, "payment.online", "payment", receipt, { gateway: pi.gateway, amount: pi.amount });
  revalidatePath("/parent/fees");
  redirect(`/receipts/${receipt}?new=1`);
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
