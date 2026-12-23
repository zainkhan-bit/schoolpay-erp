import "server-only";
import { createHash } from "node:crypto";
import type { TransactionSql } from "postgres";
import { audit, type SessionUser } from "./auth";
import { sql } from "./db";
import { EXCEPTIONS, type ExceptionKind } from "./online-payments";
import * as core from "./month-close-core";
import type { Figures, Issue, IssueItem, IssueKey, LineKey, Row } from "./month-close-core";
import { schoolClock, type Fragment } from "./school-filters";

/**
 * Month-end fee close. All receivable figures come from fee_movements(): every change of what a family owes, with its day in the
 * school's time zone. Nothing here changes an invoice, a payment or the cash book.
 */
type Db = TransactionSql | typeof sql;
export type MonthRow = { id: number; month: string; status: "draft" | "ready" | "closed"; version: number; fingerprint: string; carried: Record<string, string>; note: string; prepared_by: number | null; prepared_at: string | null; preparer: string | null; approved_at: string | null; approver: string | null };
export type Version = { version: number; figures: Figures; issues: Issue[]; carried: Record<string, string>; detail: Row[]; note: string; timezone: string; prepared_name: string; prepared_at: string; approved_name: string; approved_at: string };
export type MonthData = { figures: Figures; issues: Issue[]; detail: Row[]; fingerprint: string; timezone: string };

export const monthRows = (schoolId: number, month?: string, q: Db = sql) => q<MonthRow[]>`
  select m.id, to_char(m.month, 'YYYY-MM') as month, m.status, m.version, m.fingerprint, m.carried, m.note, m.prepared_by, m.prepared_at::text, p.name as preparer, m.approved_at::text, a.name as approver
  from fee_months m left join users p on p.id = m.prepared_by left join users a on a.id = m.approved_by where m.school_id = ${schoolId} ${month ? q`and m.month = ${`${month}-01`}` : q``} order by m.month desc`;

/** The last day no entry can be added to any more, or null. */
export async function closedThrough(schoolId: number): Promise<string | null> {
  const [r] = await sql<{ d: string | null }[]>`select (max(month) + interval '1 month' - interval '1 day')::date::text as d from fee_months where school_id = ${schoolId} and status = 'closed'`;
  return r.d;
}

export async function versions(schoolId: number, monthId: number): Promise<Omit<Version, "detail">[]> {
  return sql<Omit<Version, "detail">[]>`select version, figures, issues, carried, note, timezone, prepared_name, prepared_at::text, approved_name, approved_at::text from fee_month_versions where school_id = ${schoolId} and fee_month_id = ${monthId} order by version desc`;
}
export async function versionDetail(schoolId: number, monthId: number, version: number): Promise<Version | null> {
  const [v] = await sql<Version[]>`select version, figures, issues, carried, detail, note, timezone, prepared_name, prepared_at::text, approved_name, approved_at::text from fee_month_versions where school_id = ${schoolId} and fee_month_id = ${monthId} and version = ${version}`;
  return v ?? null;
}
export const history = (schoolId: number, monthId: number) => sql<{ id: number; action: string; reason: string; user_name: string; created_at: string }[]>`select id::int, action, reason, user_name, created_at::text from fee_month_events where school_id = ${schoolId} and fee_month_id = ${monthId} order by id desc`;

/** Works out a month from the books as they are now. */
export async function computeMonth(schoolId: number, month: string, q: Db = sql): Promise<MonthData> {
  const { timezone } = await schoolClock(schoolId), start = `${month}-01`, end = core.lastDay(month);
  const day = (col: Fragment) => q`(${col} at time zone ${timezone})::date`, within = (d: Fragment) => q`${d} between ${start}::date and ${end}::date`;
  const [moves, balances, wrong, money, noEntry, gateway, exceptions, attempts, refunds, unmatched] = await Promise.all([
    q<{ kind: LineKey; ref: string; invoice_no: string; student_id: number; day: string; amount: number; note: string | null }[]>`
      select m.kind, m.ref, i.invoice_no, m.student_id, m.day::text, m.amount, case when m.kind = 'adjustments' then (select reason from invoice_adjustments a where a.id = m.ref_id) when m.kind = 'refunds' then (select reason from refunds r where r.id = m.ref_id)
        when m.kind = 'reversals' then (select reversal_reason from payments p where p.id = m.ref_id) when m.kind = 'fees' then i.period end as note
      from fee_movements(${schoolId}, ${timezone}) m join invoices i on i.id = m.invoice_id where m.day between ${start}::date and ${end}::date order by m.day, m.kind, m.ref`,
    q<{ invoice_no: string; student_id: number; due_on: string; period: string; opening: number; closing: number }[]>`
      select i.invoice_no, i.student_id, i.due_on::text, i.period, x.opening, x.closing from (select invoice_id, coalesce(sum(amount) filter (where day < ${start}::date), 0) as opening, sum(amount) as closing from fee_movements(${schoolId}, ${timezone}) where day <= ${end}::date group by invoice_id) x
      join invoices i on i.id = x.invoice_id where x.opening <> 0 or x.closing <> 0 order by i.due_on, i.invoice_no`,
    q<{ invoice_no: string; diff: number }[]>`
      select i.invoice_no, (case when i.status = 'void' then 0 else i.amount - i.discount + i.fine - i.paid end) - coalesce(m.total, 0) as diff from invoices i
      left join (select invoice_id, sum(amount) as total from fee_movements(${schoolId}, ${timezone}) group by invoice_id) m on m.invoice_id = i.id
      where i.school_id = ${schoolId} and (case when i.status = 'void' then 0 else i.amount - i.discount + i.fine - i.paid end) <> coalesce(m.total, 0) order by i.invoice_no`,
    q<{ k: LineKey; ref: string; student_id: number | null; day: string; amount: number; m: string; note: string }[]>`
      select case p.method when 'cash' then 'received_cash' when 'online' then 'received_online' else 'received_bank' end as k, p.receipt_no as ref, p.student_id, ${day(q`p.received_at`)}::text as day, p.amount, coalesce(nullif(p.gateway, ''), initcap(p.method)) as m, p.reference as note
        from payments p where p.school_id = ${schoolId} and p.status in ('completed','refunded','reversed') and ${within(day(q`p.received_at`))}
      union all select case b.direction when 'in' then 'held_in' else 'held_out' end, 'Cash book ' || b.id, null, b.entry_date::text, case b.direction when 'in' then b.amount else -b.amount end, 'Held', b.description from cash_book b where b.school_id = ${schoolId} and b.ref_type = 'online_excess' and ${within(q`b.entry_date`)}
      union all select 'money_refunded', coalesce(p.receipt_no, 'Held money ' || e.reference), p.student_id, ${day(q`coalesce(r.confirmed_at, r.created_at)`)}::text, -r.amount, 'Refund', r.reason from refunds r left join payments p on p.id = r.payment_id left join payment_exceptions e on e.id = r.exception_id where r.school_id = ${schoolId} and r.status = 'paid' and ${within(day(q`coalesce(r.confirmed_at, r.created_at)`))}
      union all select 'money_reversed', p.receipt_no, p.student_id, b.entry_date::text, -b.amount, initcap(p.method), p.reversal_reason from cash_book b join payments p on p.id = b.ref_id and p.school_id = ${schoolId} where b.school_id = ${schoolId} and b.ref_type = 'reversal' and ${within(q`b.entry_date`)}
      order by 4, 2`,
    q<{ receipt_no: string; amount: number; day: string }[]>`
      select p.receipt_no, p.amount, ${day(q`p.received_at`)}::text as day from payments p where p.school_id = ${schoolId} and p.status in ('completed','refunded','reversed') and ${within(day(q`p.received_at`))}
        and p.amount is distinct from (select sum(b.amount) from cash_book b where b.school_id = ${schoolId} and b.ref_type = 'payment' and b.ref_id = p.id and b.direction = 'in')`,
    q<{ ref: string; mode: string; gateway: string; student_id: number; amount: number; fee: number; net: number; confirmed: string; settled_on: string | null; receipt: string | null }[]>`
      select coalesce(a.reference, a.id) as ref, a.mode, a.gateway, i.student_id, coalesce(a.confirmed_amount, a.amount) as amount, coalesce(a.gateway_fee, 0) as fee, coalesce(a.net_amount, coalesce(a.confirmed_amount, a.amount) - coalesce(a.gateway_fee, 0)) as net, ${day(q`a.confirmed_at`)}::text as confirmed, a.settled_on::text, p.receipt_no as receipt
      from payment_intents a join invoices i on i.id = a.invoice_id left join payments p on p.id = a.payment_id where a.school_id = ${schoolId} and a.status = 'succeeded' and a.mode <> 'demo' and a.confirmed_at is not null
        and (${within(day(q`a.confirmed_at`))} or ${within(q`a.settled_on`)} or (${day(q`a.confirmed_at`)} < ${start}::date and (a.settled_on is null or a.settled_on > ${end}::date) and a.mode <> 'manual') or (a.mode = 'manual' and a.settled_on <= ${end}::date and ${day(q`a.confirmed_at`)} > ${end}::date))
      order by a.confirmed_at, a.id`,
    q<{ kind: ExceptionKind; reference: string; provider: string; amount: number | null; day: string }[]>`select kind, reference, provider, amount, ${day(q`created_at`)}::text as day from payment_exceptions where school_id = ${schoolId} and status = 'open' and ${day(q`created_at`)} <= ${end}::date
      and not exists (select 1 from refunds r where r.exception_id = payment_exceptions.id and r.status in ('pending','approved')) order by created_at`,
    q<{ ref: string; mode: string; gateway: string; amount: number; day: string; transfer_ref: string | null }[]>`select coalesce(a.reference, a.id) as ref, a.mode, a.gateway, a.amount, coalesce(a.transferred_on, ${day(q`coalesce(a.sent_at, a.created_at)`)})::text as day, a.transfer_ref from payment_intents a
      where a.school_id = ${schoolId} and a.mode <> 'demo' and a.status = 'processing' and coalesce(a.transferred_on, ${day(q`coalesce(a.sent_at, a.created_at)`)}) <= ${end}::date and not exists (select 1 from payment_exceptions e where e.intent_id = a.id and e.status = 'open') order by a.created_at`,
    q<{ ref: string; amount: number; status: string; provider_status: string; day: string; reason: string }[]>`select coalesce(p.receipt_no, 'Held money ' || e.reference) as ref, r.amount, r.status, r.provider_status, ${day(q`r.created_at`)}::text as day, r.reason from refunds r left join payments p on p.id = r.payment_id left join payment_exceptions e on e.id = r.exception_id
      where r.school_id = ${schoolId} and (r.status = 'pending' or (r.status = 'approved' and r.provider_status <> '')) and ${day(q`r.created_at`)} <= ${end}::date order by r.created_at`,
    q<{ ref: string; amount: number; day: string; gateway: string }[]>`select p.receipt_no as ref, p.amount, ${day(q`p.received_at`)}::text as day, coalesce(nullif(p.gateway, ''), initcap(p.method)) as gateway from payments p where p.school_id = ${schoolId} and p.status = 'completed' and not p.reconciled and p.method <> 'cash' and ${within(day(q`p.received_at`))} order by p.received_at`,
  ]);

  const detail: Row[] = [], add = (k: LineKey, d: string, a: number, ref: string, more: Partial<Row> = {}) => detail.push({ k, d, a, ref, ...more });
  const overdue = { p: 0, n: 0 };
  for (const b of balances) {
    if (b.opening) add("opening", b.due_on, b.opening, b.invoice_no, { s: b.student_id, inv: b.invoice_no, note: b.period });
    if (b.closing) add("closing", b.due_on, b.closing, b.invoice_no, { s: b.student_id, inv: b.invoice_no, note: b.period });
    if (b.closing > 0 && b.due_on <= end) { overdue.p += Math.round(b.closing * 100); overdue.n++; }
  }
  for (const m of moves) add(m.kind, m.day, m.amount, m.ref, { s: m.student_id, inv: m.invoice_no, ...(m.note ? { note: m.note } : {}) });
  for (const p of money) add(p.k, p.day, p.amount, p.ref, { ...(p.student_id ? { s: p.student_id } : {}), m: p.m, ...(p.note ? { note: p.note } : {}) });
  for (const g of gateway) {
    const more = { s: g.student_id, m: g.gateway, note: g.receipt ?? "" }, on = g.settled_on;
    if (g.mode === "manual") { if (on && on <= end && g.confirmed > end) add("arrived_earlier", on, g.amount, g.ref, more); continue; }
    if (g.confirmed >= start && g.confirmed <= end) add("gateway_in", g.confirmed, g.amount, g.ref, more);
    if (on && on >= start && on <= end) {
      add("settled", on, g.amount, g.ref, more);
      if (g.confirmed < start) add("settled_before", on, g.amount, g.ref, more);
      if (g.fee) add("gateway_fees", on, -g.fee, g.ref, more);
      add("gateway_net", on, g.net, g.ref, more);
    }
    if (g.confirmed <= end && (!on || on > end)) add("unsettled", g.confirmed, g.amount, g.ref, more);
  }
  const figures = core.figuresOf(detail, { amount: overdue.p / 100, count: overdue.n });

  const lists = new Map<IssueKey, IssueItem[]>(), raise = (k: IssueKey, i: IssueItem) => lists.set(k, [...(lists.get(k) ?? []), i]);
  const RECON = "/accountant/reconciliation";
  for (const w of wrong) raise("ledger", { ref: w.invoice_no, a: w.diff, d: "", note: "Difference between the balance and its entries", href: `/invoices/${w.invoice_no}` });
  if (!core.rollForward(figures).agrees) raise("ledger", { ref: core.monthLabel(month), a: null, d: "", note: "The start and the entries of the month don’t add up to the end", href: "" });
  for (const r of noEntry) raise("cash_book", { ref: r.receipt_no, a: r.amount, d: r.day, note: "", href: `/receipts/${r.receipt_no}` });
  for (const e of exceptions) raise(core.EXCEPTION_ISSUE[e.kind], { ref: e.reference, a: e.amount, d: e.day, note: `${EXCEPTIONS[e.kind]} · ${e.provider}`, href: `${RECON}?view=exceptions&q=${encodeURIComponent(e.reference)}` });
  for (const a of attempts) raise(a.mode === "manual" ? "transfers" : "attempts", { ref: a.transfer_ref ?? a.ref, a: a.amount, d: a.day, note: a.gateway, href: `${RECON}?view=${a.mode === "manual" ? "transfers" : "attempts"}&range=all&q=${encodeURIComponent(a.ref)}` });
  for (const r of refunds) raise(["sending", "unknown"].includes(r.provider_status) ? "refund_unknown" : "refunds_open", { ref: r.ref, a: r.amount, d: r.day, note: r.reason, href: "/accountant/refunds" });
  for (const p of unmatched) raise("unreconciled", { ref: p.ref, a: p.amount, d: p.day, note: p.gateway, href: `/receipts/${p.ref}` });
  const issues = (Object.keys(core.ISSUES) as IssueKey[]).filter((k) => lists.has(k)).map((key): Issue => { const items = lists.get(key)!; return { key, count: items.length, amount: items.reduce((s, i) => s + Math.round((i.a ?? 0) * 100), 0) / 100, items: items.slice(0, 200) }; });
  // Two people looking at the same books get the same fingerprint, so an approval is for exactly what was submitted.
  const fingerprint = createHash("sha256").update(JSON.stringify([figures, issues, detail])).digest("hex");
  return { figures, issues, detail, fingerprint, timezone };
}

// ── Workflow ────────────────────────────────────────────────────────
export type CloseError = "not_yet" | "blocked" | "reason" | "state" | "changed" | "self" | "order";
type Result = { ok: true } | { ok: false; error: CloseError; detail?: string };
const no = (error: CloseError, detail?: string) => ({ ok: false as const, error, detail });

/** One change of a school's months at a time. Entries dated in earlier months wait for it too (closed_month_guard). */
const lock = (tx: TransactionSql, schoolId: number) => tx`select pg_advisory_xact_lock(hashtext('schoolpay.fee_month'), ${schoolId})`;
const event = (tx: TransactionSql, user: SessionUser & { schoolId: number }, id: number, action: string, reason = "") => tx`insert into fee_month_events (school_id, fee_month_id, action, reason, user_id, user_name) values (${user.schoolId}, ${id}, ${action}, ${reason}, ${user.id}, ${user.name})`;
const tell = (tx: TransactionSql, schoolId: number, who: Fragment, title: string, body: string, month: string) => tx`insert into notifications (user_id, title, body, link, category) select id, ${title}, ${body}, ${`/accountant/month-end/${month}`}, 'fees' from users where school_id = ${schoolId} and status = 'active' and ${who}`;

export async function submitMonth(user: SessionUser & { schoolId: number }, month: string, reasons: Record<string, string>, note: string): Promise<Result> {
  const { today } = await schoolClock(user.schoolId);
  const r = await sql.begin(async (tx): Promise<Result & { version?: number }> => {
    await lock(tx, user.schoolId);
    const months = await monthRows(user.schoolId, undefined, tx), early = core.notYet(month, today, months), now = months.find((m) => m.month === month);
    if (early) return no("not_yet", early);
    if (now && now.status !== "draft") return no("state");
    const data = await computeMonth(user.schoolId, month, tx);
    if (data.issues.some(core.blocks)) return no("blocked");
    const carried: Record<string, string> = {};
    for (const i of data.issues) { const why = (reasons[i.key] ?? "").trim().slice(0, 500); if (why.length < 5) return no("reason", core.ISSUES[i.key][1]); carried[i.key] = why; }
    const [m] = await tx<{ id: number }[]>`insert into fee_months (school_id, month, status, fingerprint, carried, note, prepared_by, prepared_at) values (${user.schoolId}, ${`${month}-01`}, 'ready', ${data.fingerprint}, ${tx.json(carried)}, ${note.trim().slice(0, 1000)}, ${user.id}, now())
      on conflict (school_id, month) do update set status = 'ready', fingerprint = excluded.fingerprint, carried = excluded.carried, note = excluded.note, prepared_by = excluded.prepared_by, prepared_at = now(), approved_by = null, approved_at = null returning id`;
    await event(tx, user, m.id, "submitted", note.trim().slice(0, 1000));
    await tell(tx, user.schoolId, sql`role = 'school_admin' and id <> ${user.id}`, `${core.monthLabel(month)} is ready to close`, `${user.name} prepared the fee month. Review the figures and approve or return them.`, month);
    return { ok: true };
  });
  if (r.ok) await audit(user, "fee_month.submitted", "fee_month", month, {});
  return r;
}

/** An administrator approves what someone else prepared. Only a school where nobody else could have prepared it may do both. */
export async function mayApproveMonth(user: SessionUser & { schoolId: number }, preparedBy: number | null) {
  if (user.role !== "school_admin") return false;
  if (preparedBy !== user.id) return true;
  const [other] = await sql`select 1 from users where school_id = ${user.schoolId} and id <> ${user.id} and role in ('accountant','school_admin') and status = 'active' limit 1`;
  return !other;
}

export async function approveMonth(user: SessionUser & { schoolId: number }, month: string): Promise<Result> {
  const r = await sql.begin(async (tx): Promise<Result & { version?: number }> => {
    await lock(tx, user.schoolId);
    const [m] = await monthRows(user.schoolId, month, tx);
    if (!m || m.status !== "ready") return no("state");
    if (!(await mayApproveMonth(user, m.prepared_by))) return no("self");
    const data = await computeMonth(user.schoolId, month, tx);
    if (data.fingerprint !== m.fingerprint) return no("changed");
    const version = m.version + 1;
    await tx`insert into fee_month_versions (school_id, fee_month_id, version, figures, issues, carried, detail, note, timezone, prepared_by, prepared_name, prepared_at, approved_by, approved_name)
      values (${user.schoolId}, ${m.id}, ${version}, ${tx.json(data.figures as never)}, ${tx.json(data.issues as never)}, ${tx.json(m.carried)}, ${tx.json(data.detail as never)}, ${m.note}, ${data.timezone}, ${m.prepared_by}, ${m.preparer ?? "A former user"}, ${m.prepared_at}, ${user.id}, ${user.name})`;
    await tx`update fee_months set status = 'closed', version = ${version}, approved_by = ${user.id}, approved_at = now() where id = ${m.id}`;
    await event(tx, user, m.id, "approved");
    await tell(tx, user.schoolId, sql`id = ${m.prepared_by}`, `${core.monthLabel(month)} is closed`, `${user.name} approved the fee month.`, month);
    return { ok: true, version };
  });
  if (r.ok) await audit(user, "fee_month.approved", "fee_month", month, { version: (r as { version?: number }).version }, "warning");
  return r;
}

/** Back to draft: returned by the administrator with a reason, or taken back by the person who prepared it. */
export async function returnMonth(user: SessionUser & { schoolId: number }, month: string, reason: string): Promise<Result> {
  const r = await sql.begin(async (tx): Promise<Result> => {
    await lock(tx, user.schoolId);
    const [m] = await monthRows(user.schoolId, month, tx), own = m?.prepared_by === user.id;
    if (!m || m.status !== "ready") return no("state");
    if (!own && user.role !== "school_admin") return no("self");
    if (!own && reason.trim().length < 5) return no("reason");
    await tx`update fee_months set status = 'draft' where id = ${m.id}`;
    await event(tx, user, m.id, own ? "withdrawn" : "returned", reason.trim().slice(0, 500));
    if (!own) await tell(tx, user.schoolId, sql`id = ${m.prepared_by}`, `${core.monthLabel(month)} was returned`, reason.trim().slice(0, 300), month);
    return { ok: true };
  });
  if (r.ok) await audit(user, "fee_month.returned", "fee_month", month, { reason: reason.slice(0, 300) });
  return r;
}

/** Only the latest closed month can be reopened. The approved version stays, and the next approval becomes a new one beside it. */
export async function reopenMonth(user: SessionUser & { schoolId: number }, month: string, reason: string): Promise<Result> {
  if (user.role !== "school_admin") return no("self");
  if (reason.trim().length < 5) return no("reason");
  const r = await sql.begin(async (tx): Promise<Result> => {
    await lock(tx, user.schoolId);
    const months = await monthRows(user.schoolId, undefined, tx), m = months.find((x) => x.month === month);
    if (!m || m.status !== "closed") return no("state");
    if (months.some((x) => x.month > month && x.status !== "draft")) return no("order");
    await tx`update fee_months set status = 'draft', approved_by = null, approved_at = null where id = ${m.id}`;
    await event(tx, user, m.id, "reopened", reason.trim().slice(0, 500));
    await tell(tx, user.schoolId, sql`role in ('accountant','school_admin') and id <> ${user.id}`, `${core.monthLabel(month)} was reopened`, reason.trim().slice(0, 300), month);
    return { ok: true };
  });
  if (r.ok) await audit(user, "fee_month.reopened", "fee_month", month, { reason: reason.trim().slice(0, 300) }, "critical");
  return r;
}
