"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "../auth";
import { sql } from "../db";
import { pkrExact } from "../format";
import { approveMonth, closedThrough, reopenMonth, returnMonth, submitMonth } from "../month-close";
import { ISSUES, isMonth } from "../month-close-core";
import { requirePermission } from "../permissions";
import { schoolClock } from "../school-filters";

const path = (month: string) => `/accountant/month-end/${isMonth(month) ? month : ""}`;
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
type Outcome = Awaited<ReturnType<typeof submitMonth>>;
function done(month: string, r: Outcome, ok: string): never {
  revalidatePath("/accountant/month-end");
  redirect(`${path(month)}?${r.ok ? `done=${ok}` : `error=${r.error}${r.detail ? `&detail=${encodeURIComponent(r.detail)}` : ""}`}`);
}

export async function submitFeeMonth(month: string, form: FormData) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  await requirePermission(user, "fees.collect");
  if (!isMonth(month)) redirect(path(""));
  done(month, await submitMonth(user, month, Object.fromEntries(Object.keys(ISSUES).map((k) => [k, text(form, `reason-${k}`)])), text(form, "note")), "submitted");
}
export async function approveFeeMonth(month: string) {
  const user = await requireSchoolUser(["school_admin"]);
  if (!isMonth(month)) redirect(path(""));
  done(month, await approveMonth(user, month), "approved");
}
export async function returnFeeMonth(month: string, form: FormData) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  if (!isMonth(month)) redirect(path(""));
  done(month, await returnMonth(user, month, text(form, "reason")), "returned");
}
export async function reopenFeeMonth(month: string, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  if (!isMonth(month)) redirect(path(""));
  done(month, await reopenMonth(user, month, text(form, "reason")), "reopened");
}

const ADJUST = z.object({
  kind: z.enum(["discount", "late_fee", "charge", "cancel"]), reason: z.string().trim().min(5).max(300),
  amount: z.string().trim().transform((s) => (s ? Number(s.replace(/,/g, "")) : 0)).pipe(z.number().min(0).max(10_000_000)),
  effective_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
});
/** Corrects what a family owes on one invoice, with a reason and a day. What was billed stays on record. */
export async function adjustInvoice(invoiceNo: string, form: FormData) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  await requirePermission(user, "fees.refund");
  const back = (q: string) => redirect(`/invoices/${encodeURIComponent(invoiceNo)}?${q}#correct`);
  const d = ADJUST.safeParse({ kind: form.get("kind"), reason: form.get("reason"), amount: String(form.get("amount") ?? ""), effective_on: String(form.get("effective_on") ?? "") });
  if (!d.success) back(`error=${String(d.error.issues[0]?.path[0] ?? "amount")}`);
  const { kind, reason } = d.data!, amount = Math.round(d.data!.amount * 100) / 100;
  const [{ today }, closed] = await Promise.all([schoolClock(user.schoolId), closedThrough(user.schoolId)]), on = d.data!.effective_on || today;
  if (on > today) back("error=effective_on");
  if (closed && on <= closed) back("error=closed_month");
  const r = await sql.begin(async (tx) => {
    const [i] = await tx<{ id: number; student_id: number; status: string; paid: number; fine: number; balance: number; issued_on: string }[]>`select id, student_id, status, paid, fine, amount - discount + fine - paid as balance, issued_on::text from invoices where invoice_no = ${invoiceNo} and school_id = ${user.schoolId} for update`;
    if (!i || i.status === "void") return "status";
    if (on < i.issued_on) return "effective_on";
    if (kind === "cancel" && (i.paid > 0 || i.balance <= 0)) return "paid";
    if (kind !== "cancel" && !(amount > 0)) return "amount";
    if (kind === "discount" && amount > i.balance) return "balance";
    if (kind === "late_fee" && (amount > i.fine || amount > i.balance)) return "fine";
    const change = kind === "charge" ? amount : kind === "cancel" ? -i.balance : -amount;
    await tx`insert into invoice_adjustments (school_id, invoice_id, student_id, kind, amount, reason, effective_on, created_by) values (${user.schoolId}, ${i.id}, ${i.student_id}, ${kind}, ${change}, ${reason}, ${on}, ${user.id})`;
    if (kind === "cancel") await tx`update invoices set status = 'void' where id = ${i.id}`;
    else {
      await tx`update invoices set amount = amount + ${kind === "charge" ? amount : 0}, discount = discount + ${kind === "discount" ? amount : 0}, fine = fine - ${kind === "late_fee" ? amount : 0} where id = ${i.id}`;
      await tx`update invoices set status = case when amount - discount + fine - paid <= 0 then 'paid' when due_on < ${today}::date then 'overdue' when paid > 0 then 'partial' else 'unpaid' end where id = ${i.id}`;
      if (kind === "charge") await tx`insert into invoice_lines (invoice_id, description, amount) values (${i.id}, ${reason}, ${amount})`;
    }
    await tx`insert into notifications (user_id, title, body, link, category) select g.user_id, 'Invoice corrected', ${`Invoice ${invoiceNo}: ${kind === "cancel" ? "cancelled" : `${change > 0 ? "+" : "−"} ${pkrExact(Math.abs(change))}`}. ${reason}`}, ${`/invoices/${invoiceNo}`}, 'fees' from students s join guardians g on g.id = s.guardian_id where s.id = ${i.student_id} and g.user_id is not null`;
    if (user.role !== "school_admin") await tx`insert into notifications (user_id, title, body, link, category) select id, 'Invoice corrected', ${`${user.name} corrected ${invoiceNo} by ${pkrExact(change)}. ${reason}`}, ${`/invoices/${invoiceNo}`}, 'fees' from users where school_id = ${user.schoolId} and role = 'school_admin' and status = 'active'`;
    return { change };
  });
  if (typeof r === "string") back(`error=${r}`);
  await audit(user, "invoice.adjusted", "invoice", invoiceNo, { kind, amount: (r as { change: number }).change, reason, on }, "warning");
  revalidatePath("/accountant/invoices");
  back("corrected=1");
}
