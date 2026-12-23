"use server";

import { heavyWork } from "@/lib/bounded";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "../auth";
import { requirePermission } from "../permissions";
import { sql } from "../db";
import { applyLateFees } from "../finance";
import { gatewayForAttempt } from "../payment-accounts";
import { postRefund, refundAttempt, reverseReceipt, sendRefund } from "../online-payments";
import { getSetting, saveSetting } from "../settings";
import { pkr } from "../format";
import { FEE_KINDS } from "../fee-periods";
import { feesDue, invoiceLines } from "../fee-run";
import { closedThrough } from "../month-close";
import { schoolClock } from "../school-filters";
import { safePath } from "@/lib/safe-path";

const FIN = ["school_admin", "accountant"] as const;
const fin = () => requireSchoolUser([...FIN]);

// ── Cash book ───────────────────────────────────────────────────────────
export async function closeHandover(cashierId: number, onDate: string, form: FormData) {
  const user = await fin();
  const counted = Number(form.get("counted"));
  const note = String(form.get("note") ?? "").trim().slice(0, 200);
  const back = `/accountant/cash-book?date=${onDate}`;
  if (!Number.isFinite(counted) || counted < 0) redirect(`${back}&error=counted`);
  const [e] = await sql<{ expected: number }[]>`select coalesce(sum(amount),0)::float as expected from payments where school_id = ${user.schoolId} and received_by = ${cashierId} and method = 'cash' and status = 'completed' and received_at >= (${onDate}::date::timestamp at time zone 'Asia/Karachi') and received_at < ((${onDate}::date + 1)::timestamp at time zone 'Asia/Karachi')`;
  const diff = counted - e.expected;
  if (Math.abs(diff) > 0.5 && note.length < 5) redirect(`${back}&error=note&cashier=${cashierId}`);
  await sql`insert into cash_handovers (school_id, cashier_id, on_date, expected, counted, note, closed_by) values (${user.schoolId}, ${cashierId}, ${onDate}, ${e.expected}, ${counted}, ${note}, ${user.id})
    on conflict (school_id, cashier_id, on_date) do update set counted = excluded.counted, expected = excluded.expected, note = excluded.note, closed_by = excluded.closed_by, closed_at = now()`;
  await audit(user, "cash.handover_closed", "user", cashierId, { onDate, expected: e.expected, counted, diff }, Math.abs(diff) > 0.5 ? "warning" : "info");
  revalidatePath("/accountant/cash-book");
  redirect(`${back}&closed=${cashierId}`);
}

export async function addCashEntry(form: FormData) {
  const user = await fin();
  const d = z.object({ description: z.string().trim().min(3).max(120), direction: z.enum(["in", "out"]), amount: z.coerce.number().positive().max(10_000_000), account: z.enum(["cash", "bank"]), entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/accountant/cash-book?error=${String(d.error.issues[0]?.path[0] ?? "entry")}`);
  const [{ today }, closed] = await Promise.all([schoolClock(user.schoolId), closedThrough(user.schoolId)]);
  if (d.data.entry_date > today) redirect("/accountant/cash-book?error=entry_date");
  if (closed && d.data.entry_date <= closed) redirect("/accountant/cash-book?error=closed_month");
  await sql`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, created_by) values (${user.schoolId}, ${d.data.entry_date}, ${d.data.description}, ${d.data.direction}, ${d.data.amount}, ${d.data.account}, 'manual', ${user.id})`;
  await audit(user, "cash.entry_added", "cash_book", "", d.data);
  redirect(`/accountant/cash-book?date=${d.data.entry_date}&added=1`);
}

export async function reversePayment(paymentId: number, form: FormData) {
  const user = await fin();
  await requirePermission(user, "fees.refund");
  const reason = String(form.get("reason") ?? "").trim();
  if (reason.length < 5) redirect(`/accountant/cash-book?reverse=${paymentId}&error=reason`);
  // Money taken through a merchant account has to go back through it too, so those receipts are refunded instead.
  const [online] = await sql`select 1 from payments p join payment_intents i on i.id = split_part(p.online_key, ':', 1) and i.mode <> 'demo' where p.id = ${paymentId} and p.school_id = ${user.schoolId}`;
  if (online) redirect("/accountant/cash-book?error=online");
  const done = await sql.begin((tx) => reverseReceipt(tx, paymentId, user.schoolId, reason, user.id));
  if (done) await audit(user, "payment.reverse", "payment", done.receipt_no, { reason, amount: done.amount }, "warning");
  revalidatePath("/accountant");
  redirect(`/accountant/cash-book?reversed=${done ? done.receipt_no : ""}`);
}

// ── Invoices ────────────────────────────────────────────────────────────
const billingForm = (form: FormData) => {
  const d = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), due_day: z.coerce.number().int().min(1).max(28) }).safeParse(Object.fromEntries(form));
  return d.success ? { ...d.data, kinds: FEE_KINDS.filter((k) => form.getAll("kinds").includes(k)) } : null;
};

/** Shows what a run would bill, on the invoices page, before anything is written. */
export async function previewInvoices(form: FormData) {
  await fin();
  const d = billingForm(form);
  redirect(d ? `/accountant/invoices?preview=${d.month}&due=${d.due_day}&kinds=${d.kinds.join(",")}` : "/accountant/invoices?error=month");
}

export async function generateInvoices(form: FormData) {
  const user = await fin();
  const d = billingForm(form);
  if (!d) redirect("/accountant/invoices?error=month");
  if (!d.kinds.length) redirect("/accountant/invoices?error=kinds");
  const due = `${d.month}-${String(d.due_day).padStart(2, "0")}`;
  const made: number[] = [], { today } = await schoolClock(user.schoolId);
  const { n, period } = await heavyWork(() => sql.begin(async (tx) => {
    // One run at a time per school, so two clicks or two accountants can't bill a month twice. What a student was already billed for,
    // for example at admission, is left out, and a later run only adds what is missing.
    await tx`select pg_advisory_xact_lock(hashtext('schoolpay.invoice_run'), ${user.schoolId})`;
    const { rows, period } = await feesDue(tx, user.schoolId, d.month, d.kinds);
    if (!rows.length) return { n: -1, period };
    const numbers = await tx<{ no: string }[]>`select next_invoice_no(${Number(d.month.slice(0, 4))}) as no from generate_series(1, ${rows.length})`;
    // Insert in batches (one round trip per 1,000 students) instead of one query per invoice and line.
    const nos = new Map(rows.map((r, i) => [r.student_id, numbers[i].no]));
    for (let i = 0; i < rows.length; i += 1000) {
      const chunk = rows.slice(i, i + 1000);
      const ids = await tx<{ id: number; student_id: number }[]>`insert into invoices ${tx(chunk.map((r) => ({
        school_id: user.schoolId, student_id: r.student_id, invoice_no: nos.get(r.student_id)!, period, issued_on: today, due_on: due, amount: r.amount, discount: r.discount, status: "unpaid",
      })))} returning id, student_id`;
      made.push(...ids.map((x) => x.id));
      const byStudent = new Map(ids.map((x) => [x.student_id, x.id]));
      const lines = chunk.flatMap((r) => invoiceLines(byStudent.get(r.student_id)!, r.lines));
      for (let j = 0; j < lines.length; j += 5000) await tx`insert into invoice_lines ${tx(lines.slice(j, j + 5000))}`;
    }
    return { n: rows.length, period };
  }));
  if (n < 0) redirect(`/accountant/invoices?error=exists&period=${encodeURIComponent(period)}`);
  // tell every family that the voucher is out (one alert per child)
  await sql`
    insert into notifications (user_id, title, body, link, category)
    select g.user_id, 'Fee voucher issued',
      ${period} || ' fee voucher for ' || s.full_name || ': PKR ' || to_char(i.amount - i.discount, 'FM999,999,990') || ', due ' || to_char(i.due_on, 'DD Mon') || '.',
      '/parent/fees', 'fees'
    from invoices i join students s on s.id = i.student_id join guardians g on g.id = s.guardian_id
    where i.school_id = ${user.schoolId} and i.id = any(${made}::int[]) and g.user_id is not null`;
  await audit(user, "invoices.generated", "invoice", period, { count: n, due });
  revalidatePath("/accountant/invoices");
  redirect(`/accountant/invoices?generated=${n}&period=${encodeURIComponent(period)}`);
}

export async function markOverdue() {
  const user = await fin();
  const rows = await sql`update invoices set status = 'overdue' where school_id = ${user.schoolId} and status in ('unpaid','partial') and due_on < school_today(${user.schoolId}) returning id`;
  const fined = await applyLateFees(user.schoolId);
  await audit(user, "invoices.overdue_marked", "invoice", "", { count: rows.length, lateFees: fined });
  redirect(`/accountant/invoices?overdue=${rows.length}&fined=${fined}`);
}

export async function remindFamilies(form: FormData) {
  const user = await fin();
  const ids = form.getAll("guardian").map(Number).filter(Boolean);
  if (!ids.length) redirect("/accountant/invoices?error=select");
  const rows = await sql<{ user_id: number | null; name: string; balance: number }[]>`
    select g.user_id, g.name, sum(i.amount - i.discount + i.fine - i.paid)::float as balance
    from guardians g join students s on s.guardian_id = g.id join invoices i on i.student_id = s.id and i.status in ('unpaid','partial','overdue')
    where g.school_id = ${user.schoolId} and g.id in ${sql(ids)} group by g.id`;
  const notes = rows.filter((r) => r.user_id).map((r) => ({ user_id: r.user_id!, title: "Fee reminder", body: `Dear ${r.name}, ${pkr(r.balance)} is outstanding. Pay online from the Fees page.`, link: "/parent/fees" }));
  await sql.begin(async (tx) => {
    if (notes.length) await tx`insert into notifications ${tx(notes)}`;
    await tx`insert into notification_jobs (school_id, channel, audience, title, body, scheduled_for, status, recipients, delivered, created_by, sent_at)
      values (${user.schoolId}, 'push', 'outstanding', 'Fee reminder (selected families)', 'Manual reminder from the receivables queue', now(), 'sent', ${rows.length}, ${notes.length}, ${user.id}, now())`;
  });
  await audit(user, "invoices.reminders_sent", "guardian", ids.join(","), { count: rows.length, delivered: notes.length });
  redirect(`/accountant/invoices?reminded=${notes.length}&without=${rows.length - notes.length}`);
}

// ── Expenses ────────────────────────────────────────────────────────────
export async function createExpense(form: FormData) {
  const user = await fin();
  const d = z.object({ category: z.string().trim().min(2).max(40), vendor: z.string().trim().min(2).max(80), description: z.string().trim().max(200), amount: z.coerce.number().positive().max(50_000_000), spent_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), method: z.enum(["cash", "bank", "cheque"]) })
    .safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/accountant/expenses?error=${String(d.error.issues[0]?.path[0] ?? "form")}#new`);
  const [e] = await sql<{ id: number }[]>`insert into expenses (school_id, category, vendor, description, amount, spent_on, method, status, submitted_by)
    values (${user.schoolId}, ${d.data.category}, ${d.data.vendor}, ${d.data.description}, ${d.data.amount}, ${d.data.spent_on}, ${d.data.method}, 'pending', ${user.id}) returning id`;
  await audit(user, "expense.submitted", "expense", e.id, { amount: d.data.amount });
  redirect(`/accountant/expenses?submitted=${e.id}`);
}

/** Above the school's limit an accountant can't approve their own expense: another person or the school admin does. */
export async function decideExpense(id: number, decision: "approved" | "rejected", form: FormData) {
  const user = await fin();
  const note = String(form.get("note") ?? "").trim().slice(0, 200);
  const [e] = await sql<{ submitted_by: number | null; amount: number }[]>`select submitted_by, amount::float from expenses where id = ${id} and school_id = ${user.schoolId} and status = 'pending'`;
  if (!e) redirect("/accountant/expenses");
  const { expenseSelfLimit } = await getSetting(user.schoolId, "approvals");
  if (decision === "approved" && e.submitted_by === user.id && e.amount > expenseSelfLimit && user.role !== "school_admin") redirect(`/accountant/expenses?error=self&id=${id}`);
  if (decision === "rejected" && note.length < 3) redirect(`/accountant/expenses?error=note&id=${id}`);
  const [done] = await sql`update expenses set status = ${decision}, approved_by = ${user.id}, decision_note = ${note} where id = ${id} and school_id = ${user.schoolId} and status = 'pending' returning id`;
  if (!done) redirect("/accountant/expenses");
  await audit(user, `expense.${decision}`, "expense", id, { note });
  redirect(`/accountant/expenses?${decision}=${id}`);
}

export async function payExpense(id: number) {
  const user = await fin();
  const e = await sql.begin(async (tx) => {
    const [row] = await tx<{ amount: number; method: string; vendor: string; category: string }[]>`update expenses set status = 'paid' where id = ${id} and school_id = ${user.schoolId} and status = 'approved' returning amount::float, method, vendor, category`;
    if (row) await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by) values (${user.schoolId}, school_today(${user.schoolId}), ${`${row.category} · ${row.vendor}`}, 'out', ${row.amount}, ${row.method === "cash" ? "cash" : "bank"}, 'expense', ${id}, ${user.id})`;
    return row;
  });
  if (!e) redirect("/accountant/expenses");
  await audit(user, "expense.paid", "expense", id, { amount: e.amount });
  redirect(`/accountant/expenses?paid=${id}`);
}

/** How much an accountant may approve alone. Set by the school admin. */
export async function saveApprovalLimits(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = z.object({ expense: z.coerce.number().min(0).max(50_000_000), concession: z.coerce.number().min(0).max(100) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect("/accountant/expenses?error=limits");
  const limits = { expenseSelfLimit: d.data.expense, concessionSelfPercent: d.data.concession };
  await saveSetting(user.schoolId, "approvals", limits);
  await audit(user, "finance.approval_limits_saved", "school", user.schoolId, limits, "warning");
  redirect("/accountant/expenses?limits=1");
}

// ── Reconciliation ──────────────────────────────────────────────────────
export async function reconcilePayments(form: FormData) {
  const user = await fin();
  const ids = form.getAll("payment").map(Number).filter(Boolean);
  const back = safePath(form.get("back"), "/accountant/reconciliation");
  if (!ids.length) redirect(`${back}${back.includes("?") ? "&" : "?"}error=select`);
  const rows = await sql`update payments set reconciled = true where school_id = ${user.schoolId} and id in ${sql(ids)} and status = 'completed' and not reconciled returning id`;
  await audit(user, "payments.reconciled", "payment", "", { count: rows.length });
  redirect(`${back}${back.includes("?") ? "&" : "?"}reconciled=${rows.length}`);
}

export async function requestRefund(form: FormData) {
  const user = await fin();
  await requirePermission(user, "fees.refund");
  const d = z.object({
    receipt: z.string().trim().min(4).max(40),
    amount: z.coerce.number().positive().max(10_000_000),
    reason: z.string().trim().min(10).max(500),
  }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/accountant/refunds?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const receipt = d.data.receipt.split(" ")[0].toUpperCase(), amount = Math.round(d.data.amount * 100) / 100;
  // Locking the payment makes two requests at once see each other, so together they can't ask for more than was paid.
  const r = await sql.begin(async (tx) => {
    const [p] = await tx<{ id: number; amount: number; status: string }[]>`select id, amount, status from payments where school_id = ${user.schoolId} and receipt_no = ${receipt} for update`;
    if (!p) return { error: "receipt" };
    if (p.status !== "completed") return { error: "status" };
    const [{ refunded }] = await tx<{ refunded: number }[]>`select coalesce(sum(amount), 0) as refunded from refunds where payment_id = ${p.id} and status in ('pending','approved','paid')`;
    const left = Math.round((p.amount - refunded) * 100) / 100;
    if (amount > left) return { error: `amount&max=${left}` };
    const [made] = await tx<{ id: number }[]>`insert into refunds (school_id, payment_id, amount, reason, status, requested_by) values (${user.schoolId}, ${p.id}, ${amount}, ${d.data.reason}, 'pending', ${user.id}) returning id`;
    return { id: made.id };
  });
  if ("error" in r) redirect(`/accountant/refunds?error=${r.error}`);
  await sql`insert into notifications (user_id, title, body, link) select id, 'Refund needs approval', ${`${receipt}: ${d.data.reason}`}, '/accountant/refunds' from users where school_id = ${user.schoolId} and role = 'school_admin' and status = 'active'`;
  await audit(user, "refund.requested", "refund", r.id, { receipt, amount }, "warning");
  redirect(`/accountant/refunds?requested=${r.id}`);
}

/**
 * Approving a counter or demo payment's refund books it at once. A payment that came through a merchant account is booked only
 * when the provider has confirmed the refund, or staff have entered the proof from the provider's portal.
 */
export async function decideRefund(id: number, decision: "approved" | "rejected", back: string) {
  const user = await fin();
  await requirePermission(user, "fees.refund");
  const target = back === "/accountant/refunds" ? back : "/accountant/reconciliation?view=refunds";
  const to = (query: string) => `${target}${target.includes("?") ? "&" : "?"}${query}`;
  if (user.role !== "school_admin") {
    const [own] = await sql`select 1 from refunds where id = ${id} and requested_by = ${user.id}`;
    if (own) redirect(to("error=own_refund"));
  }
  const r = await sql.begin(async (tx) => {
    const [rf] = await tx<{ amount: number }[]>`select amount from refunds where id = ${id} and school_id = ${user.schoolId} and status = 'pending' for update`;
    if (!rf) return null;
    if (decision === "rejected") {
      await tx`update refunds set status = 'rejected', decided_by = ${user.id} where id = ${id}`;
      return { amount: rf.amount, state: "rejected" };
    }
    const attempt = await refundAttempt(tx, id);
    if (!attempt) {
      await postRefund(tx, id, user.schoolId, { userId: user.id, decided: true });
      return { amount: rf.amount, state: "approved" };
    }
    const state = (await gatewayForAttempt(attempt)).gateway?.refunds === "api" ? "sending" : "manual";
    await tx`update refunds set status = 'approved', decided_by = ${user.id}, provider_status = ${state}, sent_at = now() where id = ${id}`;
    return { amount: rf.amount, state };
  });
  if (!r) redirect(target);
  await audit(user, `refund.${decision}`, "refund", id, { amount: r.amount }, "warning");
  const state = r.state === "sending" ? await sendRefund(id, user.schoolId, user.id) : r.state;
  redirect(to(`refund=${state}`));
}

// ── Fee structure & concessions ─────────────────────────────────────────
export async function saveFeeLine(form: FormData) {
  const user = await fin();
  const d = z.object({ id: z.coerce.number().int().optional(), class_id: z.coerce.number().int().positive(), name: z.string().trim().min(3).max(60), amount: z.coerce.number().min(0).max(1_000_000), frequency: z.enum(["monthly", "termly", "yearly", "once"]) })
    .safeParse(Object.fromEntries([...form.entries()].filter(([, v]) => v !== "")));
  if (!d.success) redirect(`/accountant/fee-structure?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const [cls] = await sql`select 1 from classes where id = ${d.data.class_id} and school_id = ${user.schoolId}`;
  if (!cls) redirect("/accountant/fee-structure?error=class_id");
  if (d.data.id) await sql`update fee_structures set name = ${d.data.name}, amount = ${d.data.amount}, frequency = ${d.data.frequency} where id = ${d.data.id} and school_id = ${user.schoolId}`;
  else await sql`insert into fee_structures (school_id, class_id, name, amount, frequency) values (${user.schoolId}, ${d.data.class_id}, ${d.data.name}, ${d.data.amount}, ${d.data.frequency})`;
  await audit(user, "fees.structure_saved", "class", d.data.class_id, d.data);
  redirect(`/accountant/fee-structure?class=${d.data.class_id}&saved=1`);
}

export async function deleteFeeLine(id: number, classId: number) {
  const user = await fin();
  await sql`delete from fee_structures where id = ${id} and school_id = ${user.schoolId}`;
  await audit(user, "fees.structure_line_removed", "fee_structure", id, {}, "warning");
  redirect(`/accountant/fee-structure?class=${classId}&removed=1`);
}

export async function requestConcession(form: FormData) {
  const user = await fin();
  const adm = String(form.get("student") ?? "").split("·")[0].trim();
  const d = z.object({ kind: z.enum(["sibling", "merit", "need", "staff_child"]), percent: z.coerce.number().min(1).max(100), reason: z.string().trim().min(5).max(200) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/accountant/concessions?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const [s] = await sql<{ id: number }[]>`select id from students where school_id = ${user.schoolId} and admission_no = ${adm} and status = 'active'`;
  if (!s) redirect("/accountant/concessions?error=student");
  const auto = user.role === "school_admin" || d.data.percent <= (await getSetting(user.schoolId, "approvals")).concessionSelfPercent;
  await sql`insert into concessions (school_id, student_id, kind, percent, reason, status, approved_by) values (${user.schoolId}, ${s.id}, ${d.data.kind}, ${d.data.percent}, ${d.data.reason}, ${auto ? "approved" : "pending"}, ${auto ? user.id : null})`;
  await audit(user, "concession.requested", "student", adm, { ...d.data, auto });
  redirect(`/accountant/concessions?${auto ? "approved" : "pending"}=1`);
}

export async function decideConcession(id: number, decision: "approved" | "rejected") {
  const user = await requireSchoolUser(["school_admin"]);
  await sql`update concessions set status = ${decision}, approved_by = ${user.id} where id = ${id} and school_id = ${user.schoolId} and status = 'pending'`;
  await audit(user, `concession.${decision}`, "concession", id);
  redirect(`/accountant/concessions?decided=${decision}`);
}

/** Late fee policy: flat amount added once to each invoice still unpaid `grace_days` after its due date. */
export async function saveLateFee(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = z.object({ late_fee: z.coerce.number().min(0).max(100_000), grace_days: z.coerce.number().int().min(0).max(90) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect("/accountant/fee-structure?error=late_fee");
  await saveSetting(user.schoolId, "fees", { ...(await getSetting(user.schoolId, "fees")), lateFee: d.data.late_fee, lateFeeGraceDays: d.data.grace_days });
  await audit(user, "fees.late_fee_saved", "school", user.schoolId, d.data, "warning");
  redirect("/accountant/fee-structure?late_fee=1");
}
