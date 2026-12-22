"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "../auth";
import { requirePermission } from "../permissions";
import { sql } from "../db";
import { applyLateFees } from "../finance";
import { getSetting, saveSetting } from "../settings";
import { pkr, todayISO } from "../format";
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
  if (d.data.entry_date > todayISO()) redirect("/accountant/cash-book?error=entry_date");
  await sql`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, created_by) values (${user.schoolId}, ${d.data.entry_date}, ${d.data.description}, ${d.data.direction}, ${d.data.amount}, ${d.data.account}, 'manual', ${user.id})`;
  await audit(user, "cash.entry_added", "cash_book", "", d.data);
  redirect(`/accountant/cash-book?date=${d.data.entry_date}&added=1`);
}

export async function reversePayment(paymentId: number, form: FormData) {
  const user = await fin();
  await requirePermission(user, "fees.refund");
  const reason = String(form.get("reason") ?? "").trim();
  if (reason.length < 5) redirect(`/accountant/cash-book?reverse=${paymentId}&error=reason`);
  const done = await sql.begin(async (tx) => {
    const [p] = await tx<{ id: number; invoice_id: number | null; amount: number; method: string; receipt_no: string }[]>`
      update payments set status = 'reversed', reversal_reason = ${reason} where id = ${paymentId} and school_id = ${user.schoolId} and status = 'completed' returning id, invoice_id, amount::float, method, receipt_no`;
    if (!p) return null;
    if (p.invoice_id) await tx`update invoices set paid = greatest(paid - ${p.amount}, 0), status = case when status = 'void' then status when paid - ${p.amount} <= 0 then (case when due_on < current_date then 'overdue' else 'unpaid' end) else 'partial' end where id = ${p.invoice_id} and school_id = ${user.schoolId}`;
    await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by) values (${user.schoolId}, current_date, ${`Reversal of ${p.receipt_no}`}, 'out', ${p.amount}, ${p.method === "cash" ? "cash" : "bank"}, 'reversal', ${p.id}, ${user.id})`;
    return p;
  });
  if (done) await audit(user, "payment.reverse", "payment", done.receipt_no, { reason, amount: done.amount }, "warning");
  revalidatePath("/accountant");
  redirect(`/accountant/cash-book?reversed=${done ? done.receipt_no : ""}`);
}

// ── Invoices ────────────────────────────────────────────────────────────
export async function generateInvoices(form: FormData) {
  const user = await fin();
  const d = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), due_day: z.coerce.number().int().min(1).max(28) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect("/accountant/invoices?error=month");
  const [y, m] = d.data.month.split("-").map(Number);
  const period = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const due = `${d.data.month}-${String(d.data.due_day).padStart(2, "0")}`;
  const [exists] = await sql`select 1 from invoices where school_id = ${user.schoolId} and period = ${period} limit 1`;
  if (exists) redirect(`/accountant/invoices?error=exists&period=${encodeURIComponent(period)}`);
  const n = await sql.begin(async (tx) => {
    // Invoice numbers are unique across every school, so number them under one lock and re-check the period inside it
    // (two clicks or two accountants at once can no longer bill a month twice or collide on a number).
    await tx`select pg_advisory_xact_lock(hashtext('schoolpay.invoice_no'))`;
    const [dup] = await tx`select 1 from invoices where school_id = ${user.schoolId} and period = ${period} limit 1`;
    if (dup) return -1;
    const [{ seq }] = await tx<{ seq: number }[]>`select coalesce(max((regexp_match(invoice_no, '(\\d+)$'))[1]::bigint), 0)::int as seq from invoices`;
    const rows = await tx<{ student_id: number; amount: number; discount: number; lines: { d: string; a: number }[] }[]>`
      select s.id as student_id, sum(f.amount)::float as amount,
        round(sum(f.amount) * coalesce((select max(c.percent) from concessions c where c.student_id = s.id and c.status = 'approved'), 0) / 100)::float as discount,
        json_agg(json_build_object('d', f.name, 'a', f.amount)) as lines
      from students s join sections se on se.id = s.section_id join fee_structures f on f.class_id = se.class_id and f.frequency = 'monthly'
      where s.school_id = ${user.schoolId} and s.status = 'active' group by s.id order by s.id`;
    // Insert in batches (one round trip per 1,000 students) instead of one query per invoice and line.
    const nos = new Map(rows.map((r, i) => [r.student_id, `INV-${y}-${String(seq + i + 1).padStart(5, "0")}`]));
    for (let i = 0; i < rows.length; i += 1000) {
      const chunk = rows.slice(i, i + 1000);
      const ids = await tx<{ id: number; student_id: number }[]>`insert into invoices ${tx(chunk.map((r) => ({
        school_id: user.schoolId, student_id: r.student_id, invoice_no: nos.get(r.student_id)!, period, issued_on: todayISO(), due_on: due, amount: r.amount, discount: r.discount, status: "unpaid",
      })))} returning id, student_id`;
      const byStudent = new Map(ids.map((x) => [x.student_id, x.id]));
      const lines = chunk.flatMap((r) => r.lines.map((l) => ({ invoice_id: byStudent.get(r.student_id)!, description: l.d, amount: l.a })));
      for (let j = 0; j < lines.length; j += 5000) await tx`insert into invoice_lines ${tx(lines.slice(j, j + 5000))}`;
    }
    return rows.length;
  });
  if (n < 0) redirect(`/accountant/invoices?error=exists&period=${encodeURIComponent(period)}`);
  // tell every family that the voucher is out (one alert per child)
  await sql`
    insert into notifications (user_id, title, body, link, category)
    select g.user_id, 'Fee voucher issued',
      ${period} || ' fee voucher for ' || s.full_name || ': PKR ' || to_char(i.amount - i.discount, 'FM999,999,990') || ', due ' || to_char(i.due_on, 'DD Mon') || '.',
      '/parent/fees', 'fees'
    from invoices i join students s on s.id = i.student_id join guardians g on g.id = s.guardian_id
    where i.school_id = ${user.schoolId} and i.period = ${period} and g.user_id is not null`;
  await audit(user, "invoices.generated", "invoice", period, { count: n, due });
  revalidatePath("/accountant/invoices");
  redirect(`/accountant/invoices?generated=${n}&period=${encodeURIComponent(period)}`);
}

export async function markOverdue() {
  const user = await fin();
  const rows = await sql`update invoices set status = 'overdue' where school_id = ${user.schoolId} and status in ('unpaid','partial') and due_on < current_date returning id`;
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
  if (notes.length) await sql`insert into notifications ${sql(notes)}`;
  await sql`insert into notification_jobs (school_id, channel, audience, title, body, scheduled_for, status, recipients, delivered, created_by, sent_at)
    values (${user.schoolId}, 'sms', 'outstanding', 'Fee reminder (selected families)', 'Manual reminder from the receivables queue', now(), 'sent', ${rows.length}, 0, ${user.id}, now())`;
  await audit(user, "invoices.reminders_sent", "guardian", ids.join(","), { count: rows.length });
  redirect(`/accountant/invoices?reminded=${rows.length}`);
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

/** Approve needs a second person when the submitter approves their own request above PKR 50,000. */
export async function decideExpense(id: number, decision: "approved" | "rejected", form: FormData) {
  const user = await fin();
  const note = String(form.get("note") ?? "").trim().slice(0, 200);
  const [e] = await sql<{ submitted_by: number | null; amount: number }[]>`select submitted_by, amount::float from expenses where id = ${id} and school_id = ${user.schoolId} and status = 'pending'`;
  if (!e) redirect("/accountant/expenses");
  if (decision === "approved" && e.submitted_by === user.id && e.amount > 50000 && user.role !== "school_admin") redirect(`/accountant/expenses?error=self&id=${id}`);
  if (decision === "rejected" && note.length < 3) redirect(`/accountant/expenses?error=note&id=${id}`);
  await sql`update expenses set status = ${decision}, approved_by = ${user.id}, decision_note = ${note} where id = ${id}`;
  await audit(user, `expense.${decision}`, "expense", id, { note });
  redirect(`/accountant/expenses?${decision}=${id}`);
}

export async function payExpense(id: number) {
  const user = await fin();
  const [e] = await sql<{ amount: number; method: string; vendor: string; category: string }[]>`update expenses set status = 'paid' where id = ${id} and school_id = ${user.schoolId} and status = 'approved' returning amount::float, method, vendor, category`;
  if (e) {
    await sql`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by) values (${user.schoolId}, current_date, ${`${e.category} · ${e.vendor}`}, 'out', ${e.amount}, ${e.method === "cash" ? "cash" : "bank"}, 'expense', ${id}, ${user.id})`;
    await audit(user, "expense.paid", "expense", id, { amount: e.amount });
  }
  redirect(`/accountant/expenses?paid=${id}`);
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
  const receipt = d.data.receipt.split(" ")[0].toUpperCase();
  const [p] = await sql<{ id: number; amount: number; status: string; refunded: number }[]>`
    select p.id, p.amount::float, p.status, coalesce((select sum(amount) from refunds r where r.payment_id = p.id and r.status in ('pending','approved','paid')), 0)::float as refunded
    from payments p where p.school_id = ${user.schoolId} and p.receipt_no = ${receipt}`;
  if (!p) redirect("/accountant/refunds?error=receipt");
  if (p.status !== "completed") redirect("/accountant/refunds?error=status");
  if (d.data.amount > p.amount - p.refunded) redirect(`/accountant/refunds?error=amount&max=${p.amount - p.refunded}`);
  const [r] = await sql<{ id: number }[]>`insert into refunds (school_id, payment_id, amount, reason, status, requested_by) values (${user.schoolId}, ${p.id}, ${d.data.amount}, ${d.data.reason}, 'pending', ${user.id}) returning id`;
  await sql`insert into notifications (user_id, title, body, link) select id, 'Refund needs approval', ${`${receipt}: ${d.data.reason}`}, '/accountant/refunds' from users where school_id = ${user.schoolId} and role = 'school_admin' and status = 'active'`;
  await audit(user, "refund.requested", "refund", r.id, { receipt, amount: d.data.amount }, "warning");
  redirect(`/accountant/refunds?requested=${r.id}`);
}

export async function decideRefund(id: number, decision: "approved" | "rejected", back: string) {
  const user = await fin();
  await requirePermission(user, "fees.refund");
  const target = back === "/accountant/refunds" ? back : "/accountant/reconciliation";
  if (user.role !== "school_admin") {
    const [own] = await sql`select 1 from refunds where id = ${id} and requested_by = ${user.id}`;
    if (own) redirect(`${target}?error=own_refund`);
  }
  const r = await sql.begin(async (tx) => {
    const [rf] = await tx<{ payment_id: number; amount: number }[]>`update refunds set status = ${decision === "approved" ? "paid" : "rejected"}, decided_by = ${user.id}
      where id = ${id} and school_id = ${user.schoolId} and status = 'pending' returning payment_id, amount::float`;
    if (!rf || decision === "rejected") return rf;
    // A partial refund keeps the payment "completed" (its remaining amount still counts); only a full refund marks it refunded.
    const [p] = await tx<{ invoice_id: number | null; method: string; receipt_no: string }[]>`
      update payments set status = case when (select coalesce(sum(amount), 0) from refunds where payment_id = ${rf.payment_id} and status = 'paid') >= amount - 0.005 then 'refunded' else status end
      where id = ${rf.payment_id} and school_id = ${user.schoolId} returning invoice_id, method, receipt_no`;
    if (p?.invoice_id) await tx`update invoices set paid = greatest(paid - ${rf.amount}, 0),
      status = case when status = 'void' then status when paid - ${rf.amount} <= 0 then (case when due_on < current_date then 'overdue' else 'unpaid' end) else 'partial' end
      where id = ${p.invoice_id} and school_id = ${user.schoolId}`;
    await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by) values (${user.schoolId}, current_date, ${`Refund of ${p?.receipt_no ?? ""}`}, 'out', ${rf.amount}, 'bank', 'refund', ${id}, ${user.id})`;
    return rf;
  });
  if (r) await audit(user, `refund.${decision}`, "refund", id, { amount: r.amount }, "warning");
  redirect(`${target}?refund=${decision}`);
}

// ── Gateways ────────────────────────────────────────────────────────────
export async function saveGateway(form: FormData) {
  const user = await fin();
  const d = z.object({ provider: z.enum(["JazzCash", "Easypaisa", "Stripe", "1LINK / bank transfer"]), merchant_id: z.string().trim().regex(/^[A-Za-z0-9_-]{4,40}$/), mode: z.enum(["test", "live"]), secret: z.string().trim().max(200).optional().default("") })
    .safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/accountant/gateways?error=${String(d.error.issues[0]?.path[0] ?? "form")}&provider=${encodeURIComponent(String(form.get("provider") ?? ""))}`);
  const [cur] = await sql<{ secret_hint: string }[]>`select secret_hint from payment_gateways where school_id = ${user.schoolId} and provider = ${d.data.provider}`;
  if (!d.data.secret && !cur?.secret_hint) redirect(`/accountant/gateways?error=secret&provider=${encodeURIComponent(d.data.provider)}`);
  // The secret itself is never stored: in production it lives in the server's secret store. We keep a fingerprint to detect changes.
  const hint = d.data.secret ? `••••${d.data.secret.slice(-4)} · ${createHash("sha256").update(d.data.secret).digest("hex").slice(0, 8)}` : cur!.secret_hint;
  const enabled = form.get("enabled") === "on";
  await sql`insert into payment_gateways (school_id, provider, mode, merchant_id, enabled, status, secret_hint, updated_at)
    values (${user.schoolId}, ${d.data.provider}, ${d.data.mode}, ${d.data.merchant_id}, ${enabled}, 'not_connected', ${hint}, now())
    on conflict (school_id, provider) do update set mode = excluded.mode, merchant_id = excluded.merchant_id, enabled = excluded.enabled, secret_hint = excluded.secret_hint, updated_at = now(),
      status = case when payment_gateways.merchant_id = excluded.merchant_id and payment_gateways.secret_hint = excluded.secret_hint and payment_gateways.mode = excluded.mode then payment_gateways.status else 'not_connected' end`;
  await audit(user, "gateway.saved", "payment_gateway", d.data.provider, { mode: d.data.mode, enabled }, d.data.mode === "live" ? "warning" : "info");
  redirect(`/accountant/gateways?saved=1&provider=${encodeURIComponent(d.data.provider)}`);
}

/** Connection test. Without real provider credentials this simulates the handshake: merchant IDs starting with "fail" are rejected. */
export async function testGateway(provider: string) {
  const user = await fin();
  const [g] = await sql<{ merchant_id: string; secret_hint: string }[]>`select merchant_id, secret_hint from payment_gateways where school_id = ${user.schoolId} and provider = ${provider}`;
  if (!g) redirect("/accountant/gateways");
  const ok = Boolean(g.secret_hint) && !/^fail/i.test(g.merchant_id);
  await sql`update payment_gateways set status = ${ok ? "connected" : "error"}, webhook_verified = ${ok}, last_tested_at = now() where school_id = ${user.schoolId} and provider = ${provider}`;
  await audit(user, ok ? "gateway.test_passed" : "gateway.test_failed", "payment_gateway", provider, {}, ok ? "info" : "warning");
  redirect(`/accountant/gateways?provider=${encodeURIComponent(provider)}&${ok ? "tested=1" : "error=test"}`);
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
  const auto = user.role === "school_admin" || d.data.percent <= 25;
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
