import "server-only";
import type { TransactionSql } from "postgres";
import { asWorker, sql, withSchool } from "./db";
import { allocatePayment, payableInvoice } from "./fees-core";
import { pkrExact as pkr } from "./format";
import { gatewayForAttempt, noteProviderAnswer, transferKey } from "./payment-accounts";
import { fromMinorUnits, GatewayError, maskPayload, toMinorUnits, type ProviderReport, type RefundResult } from "./gateways";

/**
 * Online fee payments. An attempt (payment_intents) records what a family tried to pay; a payment is the accounting record.
 * Everything a provider says, by IPN, status inquiry or the demo page, goes through applyReport, which is the only way an
 * attempt can become a payment. It is safe to call any number of times, in any order, from any number of servers.
 */

type Tx = TransactionSql;
export type Via = "simulator" | "webhook" | "notification" | "status_check" | "review" | "staff";
export type ExceptionKind = "amount_mismatch" | "amount_unconfirmed" | "merchant_mismatch" | "currency_mismatch" | "reference_mismatch" |
  "duplicate_reference" | "excess" | "unmatched" | "dispute" | "provider_refund" | "provider_reversal" | "no_answer";

export const EXCEPTIONS: Record<ExceptionKind, string> = {
  amount_mismatch: "Amount differs", amount_unconfirmed: "Amount not confirmed", merchant_mismatch: "Different merchant account", currency_mismatch: "Different currency",
  reference_mismatch: "Different reference", duplicate_reference: "Provider reference used twice", excess: "Paid more than was due", unmatched: "No matching payment attempt",
  dispute: "Disputed by the payer", provider_refund: "Refunded at the provider", provider_reversal: "Reversed at the provider", no_answer: "No final answer from the provider",
};

type Attempt = {
  id: string; school_id: number; invoice_id: number; amount: string; gateway: string; mode: string; merchant_id: string; reference: string | null; method: string;
  status: string; payment_id: number | null; created_by: number | null; provider_ref: string | null; settled_on: string | null; account_id: number | null; transfer_ref: string | null;
};
export type Applied = { status: string; receipt?: string; replay?: boolean; reason?: ExceptionKind | "missing" };

/** Minutes until the next automatic look at an attempt, by how many looks it has had. After the last one it is left to staff. */
const CHECKS = [1, 2, 5, 15, 60, 360, 1440, 1440, 1440];

async function audit(tx: Tx | typeof sql, schoolId: number | null, action: string, entity: string, entityId: string, details: object, severity: "info" | "warning" | "critical" = "info", userId: number | null = null) {
  await tx`insert into audit_log (school_id, user_id, action, entity, entity_id, details, severity, ip)
    values (${schoolId}, ${userId}, ${action}, ${entity}, ${entityId}, ${sql.json(details as never)}, ${severity}, '')`;
}

/** Records something a person has to look at, once, and tells the accounts office. */
async function raise(tx: Tx, a: Pick<Attempt, "school_id" | "id" | "gateway" | "reference">, kind: ExceptionKind, amount: string | null, detail: string) {
  const [made] = await tx`insert into payment_exceptions (school_id, intent_id, kind, amount, provider, reference, detail)
    values (${a.school_id}, ${a.id}, ${kind}, ${amount}, ${a.gateway}, ${a.reference ?? a.id}, ${detail}) on conflict do nothing returning id`;
  if (!made) return;
  await tellAccounts(tx, a.school_id, `Online payment needs review: ${EXCEPTIONS[kind].toLowerCase()}`, `${a.gateway} ${a.reference ?? a.id}. ${detail}`);
  await audit(tx, a.school_id, "payment.exception_raised", "payment_intent", a.id, { kind, amount }, "warning");
}
async function tellAccounts(tx: Tx | typeof sql, schoolId: number, title: string, body: string) {
  await tx`insert into notifications (user_id, title, body, link, category) select id, ${title}, ${body}, '/accountant/reconciliation?view=exceptions', 'fees'
    from users where school_id = ${schoolId} and role in ('accountant','school_admin') and status = 'active'`;
}

/** One receipt: payment row, invoice balance and cash book entry. The caller holds the invoice lock and has checked the balance. */
export async function postOnlinePayment(tx: Tx, p: { schoolId: number; invoiceId: number; studentId: number; amount: string; reference: string; gateway: string; key: string; userId?: number | null; transfer?: "bank" | "online" }) {
  const [{ n }] = await tx<{ n: number }[]>`select nextval('receipt_no_seq')::int as n`;
  const receipt = `RCPT-${String(n).padStart(6, "0")}`;
  const [row] = await tx<{ id: number }[]>`
    insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method, reference, status, gateway, online_key, received_by, reconciled)
    values (${p.schoolId}, ${p.invoiceId}, ${p.studentId}, ${receipt}, ${p.amount}, ${p.transfer ?? "online"}, ${p.reference}, 'completed', ${p.gateway}, ${p.key}, ${p.transfer ? p.userId ?? null : null}, ${Boolean(p.transfer)}) returning id`;
  await tx`update invoices set paid = paid + ${p.amount}::numeric, status = case when paid + ${p.amount}::numeric >= amount - discount + fine then 'paid' else 'partial' end where id = ${p.invoiceId}`;
  await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by)
    values (${p.schoolId}, school_today(${p.schoolId}), ${`${p.transfer ? "Transfer" : "Online"} receipt ${receipt} (${p.gateway})`}, 'in', ${p.amount}, 'bank', 'payment', ${row.id}, ${p.userId ?? null})`;
  return { id: row.id, receipt };
}

/** Posts confirmed money: as much as the invoice still needs, and the rest as an excess for staff to deal with. */
async function post(tx: Tx, a: Attempt, minor: number, providerRef: string, via: Via, userId: number | null = null): Promise<Applied> {
  const [inv] = await tx<{ student_id: number; status: string; balance: string; invoice_no: string }[]>`
    select student_id, status, (amount - discount + fine - paid)::text as balance, invoice_no from invoices where id = ${a.invoice_id} and school_id = ${a.school_id} for update`;
  const due = inv && payableInvoice({ status: inv.status, balance: Number(inv.balance) }) ? toMinorUnits(inv.balance) ?? 0 : 0;
  const applied = Math.min(minor, due), extra = minor - applied;
  const paid = applied > 0 ? await postOnlinePayment(tx, {
    schoolId: a.school_id, invoiceId: a.invoice_id, studentId: inv.student_id, amount: fromMinorUnits(applied), reference: providerRef, gateway: a.gateway, key: a.id, userId, transfer: a.mode === "manual" ? (a.method === "bank_transfer" ? "bank" : "online") : undefined,
  }) : null;
  await tx`update payment_intents set status = 'succeeded', payment_id = ${paid?.id ?? null}, settled_via = ${via}, provider_ref = ${a.mode === "manual" ? null : providerRef},
    confirmed_at = now(), confirmed_amount = ${fromMinorUnits(minor)}, check_count = 0,
    next_check_at = case when mode = 'demo' or settled_on is not null then null else now() + interval '1 day' end where id = ${a.id}`;
  await tx`update payment_exceptions set status = 'resolved', resolution = 'confirmed', reason = 'A later answer from the provider matched.', resolved_at = now() where intent_id = ${a.id} and status = 'open'`;
  if (extra > 0) {
    // The school holds this money, so the bank side of the cash book must show it even though no invoice took it.
    await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type)
      values (${a.school_id}, school_today(${a.school_id}), ${`Online payment above the balance, held (${a.gateway} ${a.reference ?? a.id})`}, 'in', ${fromMinorUnits(extra)}, 'bank', 'online_excess')`;
    await raise(tx, a, "excess", fromMinorUnits(extra), `${pkr(minor / 100)} was confirmed, but invoice ${inv?.invoice_no ?? ""} had ${pkr(due / 100)} left to pay.`);
  }
  const body = paid ? `${pkr(applied / 100)} received. Receipt ${paid.receipt}${extra > 0 ? `. ${pkr(extra / 100)} was more than the balance; the accounts office will contact you.` : ""}`
    : `${pkr(minor / 100)} was received, but the invoice was already settled. The accounts office will contact you about it.`;
  // The payer, and the guardian when a student paid.
  await tx`insert into notifications (user_id, title, body, link, category)
    select distinct u, 'Payment received', ${body}, ${paid ? `/receipts/${paid.receipt}` : "/notifications"}, 'fees' from (
      select ${a.created_by}::int as u union select g.user_id from students s join guardians g on g.id = s.guardian_id where s.id = ${inv?.student_id ?? 0}) x where u is not null`;
  await audit(tx, a.school_id, "payment.online_confirmed", "payment_intent", a.id, { receipt: paid?.receipt, amount: minor / 100, applied: applied / 100, extra: extra / 100, via, ref: providerRef }, extra > 0 ? "warning" : "info", userId);
  return { status: "succeeded", receipt: paid?.receipt, replay: false, ...(extra > 0 ? { reason: "excess" as const } : {}) };
}

const attemptColumns = (q: Tx | typeof sql) => q`id, school_id, invoice_id, amount::text, gateway, mode, merchant_id, reference, method, status, payment_id, created_by, provider_ref, settled_on::text, account_id, transfer_ref`;

/**
 * Runs `fn` inside the school an attempt belongs to. Payments are followed by jobs, provider callbacks and the family's own
 * pages, so the school always comes from the stored attempt, never from the caller.
 */
async function inAttemptSchool<T>(intentId: string, fn: (schoolId: number) => Promise<T>): Promise<T | null> {
  const [a] = await asWorker(() => sql<{ school_id: number }[]>`select school_id from payment_intents where id = ${intentId}`);
  return a ? withSchool(a.school_id, () => fn(a.school_id)) : null;
}

const OPEN = ["created", "processing", "missing"];

/** Applies what a provider said (already authenticated) to an attempt. */
export async function applyReport(intentId: string, r: ProviderReport, via: Via): Promise<Applied> {
  return (await inAttemptSchool(intentId, async () => {
    const applied = await applyInSchool(intentId, r, via);
    if (!OPEN.includes(applied.status)) await sql`update payment_exceptions set status = 'resolved', resolution = 'answered', reason = 'The provider gave a final answer later.', resolved_at = now() where intent_id = ${intentId} and kind = 'no_answer' and status = 'open'`;
    return applied;
  })) ?? { status: "missing", reason: "missing" };
}

async function applyInSchool(intentId: string, r: ProviderReport, via: Via): Promise<Applied> {
  return sql.begin(async (tx): Promise<Applied> => {
    const [a] = await tx<Attempt[]>`select ${attemptColumns(tx)} from payment_intents where id = ${intentId} for update`;
    if (!a) return { status: "missing", reason: "missing" };
    await tx`update payment_intents set checked_at = now(), provider_code = ${r.code}, provider_message = ${r.message}, method = coalesce(nullif(${r.method ?? ""}, ''), method),
      gateway_fee = coalesce(${r.feeMinor === undefined ? null : fromMinorUnits(r.feeMinor)}::numeric, gateway_fee), net_amount = coalesce(${r.netMinor === undefined ? null : fromMinorUnits(r.netMinor)}::numeric, net_amount),
      settled_on = coalesce(${r.settledOn ?? null}::date, settled_on) where id = ${a.id}`;

    if (r.state === "paid") {
      if (a.status === "succeeded") {
        const [p] = a.payment_id ? await tx<{ receipt_no: string }[]>`select receipt_no from payments where id = ${a.payment_id}` : [];
        return { status: "succeeded", receipt: p?.receipt_no, replay: true };
      }
      const expected = toMinorUnits(a.amount) ?? 0;
      let amount = r.amountMinor;
      if (amount === undefined) {
        // Some status answers leave the amount out; a signed notification about the same order may already have given it.
        const [seen] = await tx<{ amount: string }[]>`select payload->>'pp_Amount' as amount from payment_webhook_events
          where intent_id = ${a.id} and school_id = ${a.school_id} and signature_ok and payload->>'pp_Amount' ~ '^[0-9]{1,13}$' order by id desc limit 1`;
        if (seen) amount = Number(seen.amount);
      }
      const ref = r.providerRef || a.reference || a.id;
      const [taken] = await tx<{ id: string }[]>`select id from payment_intents where gateway = ${a.gateway} and provider_ref = ${ref} and id <> ${a.id}`;
      const problem: [ExceptionKind, string] | null =
        r.reference && a.reference && r.reference !== a.reference ? ["reference_mismatch", `The provider reported order ${r.reference}.`]
        : r.merchant && a.merchant_id && r.merchant !== a.merchant_id ? ["merchant_mismatch", "The money was reported on another merchant account."]
        : r.currency && r.currency !== "PKR" ? ["currency_mismatch", `The provider reported ${r.currency}.`]
        : taken ? ["duplicate_reference", `Provider reference ${ref} already belongs to another payment.`]
        : amount === undefined ? ["amount_unconfirmed", "The provider confirmed the payment without saying how much was paid."]
        : amount !== expected ? ["amount_mismatch", `${pkr(expected / 100)} was asked for and ${pkr(amount / 100)} was confirmed.`] : null;
      // A late "paid" about money the provider has since taken back, or a problem staff have already closed, changes nothing.
      const [known] = await tx`select 1 from payment_exceptions where intent_id = ${a.id} and ((status = 'open' and kind in ('dispute','provider_refund','provider_reversal'))
        or (status = 'resolved' and resolution = 'closed' and kind = ${problem?.[0] ?? ""}))`;
      if (known) return { status: a.status };
      if (problem) {
        await tx`update payment_intents set status = 'review', next_check_at = null, confirmed_at = coalesce(confirmed_at, now()), confirmed_amount = ${amount === undefined ? null : fromMinorUnits(amount)},
          provider_ref = case when ${Boolean(taken)} then provider_ref else ${ref} end where id = ${a.id}`;
        await raise(tx, a, problem[0], amount === undefined ? null : fromMinorUnits(amount), problem[1]);
        return { status: "review", reason: problem[0] };
      }
      return post(tx, a, amount!, ref, via);
    }

    if (r.state === "refunded" || r.state === "reversed" || r.state === "disputed") {
      const kind = r.state === "refunded" ? "provider_refund" : r.state === "reversed" ? "provider_reversal" : "dispute";
      const [ours] = await tx`select 1 from refunds f left join payment_exceptions e on e.id = f.exception_id
        where f.status in ('approved','paid') and f.provider_status <> '' and (f.payment_id = ${a.payment_id} or e.intent_id = ${a.id}) limit 1`;
      // A refund the school asked for itself is not news.
      if (r.state === "refunded" && ours) return { status: a.status };
      const [closed] = await tx`select 1 from payment_exceptions where intent_id = ${a.id} and kind = ${kind} and status = 'resolved'`;
      if (closed) return { status: a.status };
      if (a.status !== "succeeded") await tx`update payment_intents set status = 'review', next_check_at = null where id = ${a.id}`;
      await raise(tx, a, kind, a.amount, `${a.gateway} reports: ${r.message || EXCEPTIONS[kind]}.`);
      return { status: a.status === "succeeded" ? "succeeded" : "review", reason: kind };
    }

    // Failed, cancelled or expired never undoes confirmed money, whatever order the messages arrive in.
    if ((r.state === "failed" || r.state === "cancelled" || r.state === "expired") && ["created", "processing"].includes(a.status)) {
      await tx`update payment_intents set status = ${r.state} where id = ${a.id}`;
      await audit(tx, a.school_id, `checkout.${r.state}`, "payment_intent", a.id, { code: r.code, via }, r.state === "failed" ? "warning" : "info");
      return { status: r.state };
    }
    return { status: a.status };
  });
}

export type Checked = Applied & { problem?: string; checked: boolean };

/**
 * Asks the provider about an attempt and applies the answer. Looks at most once every ten seconds unless staff ask,
 * so reloading the page can't flood the provider.
 */
export async function recheckAttempt(intentId: string, opts: { schoolId?: number; force?: boolean } = {}): Promise<Checked> {
  return (await inAttemptSchool(intentId, (schoolId) => (opts.schoolId && opts.schoolId !== schoolId ? Promise.resolve(null) : askProvider(intentId, schoolId, Boolean(opts.force))))) ?? { status: "missing", checked: false };
}

async function askProvider(intentId: string, schoolId: number, force: boolean): Promise<Checked> {
  const [a] = await sql<(Attempt & { check_count: number; overdue: boolean; stale: boolean })[]>`
    update payment_intents set checked_at = now(), check_count = check_count + 1,
      next_check_at = case when status in ('review') or check_count >= ${CHECKS.length} then null
        when status = 'succeeded' then case when settled_on is null then now() + interval '1 day' end
        else now() + make_interval(mins => (${`{${CHECKS.join(",")}}`}::text::int[])[check_count + 1]) end
    where id = ${intentId} and mode in ('sandbox','live') and school_id = ${schoolId}
      and (${force} or checked_at is null or checked_at < now() - interval '10 seconds')
    returning ${attemptColumns(sql)}, check_count, expires_at < now() - interval '5 minutes' as overdue, expires_at < now() - interval '1 day' as stale`;
  if (!a) {
    const [now] = await sql<{ status: string }[]>`select status from payment_intents where id = ${intentId}`;
    return { status: now?.status ?? "missing", checked: false };
  }
  const { gateway, problem, accountId } = await gatewayForAttempt(a);
  if (!gateway) return { status: a.status, checked: false, problem };
  let report: ProviderReport;
  try {
    report = await gateway.checkStatus({ reference: a.reference ?? a.id, amountMinor: toMinorUnits(a.amount) ?? 0 });
  } catch (e) {
    const message = e instanceof GatewayError ? e.message : "The provider’s answer could not be read.";
    await sql`update payment_intents set provider_message = ${message} where id = ${a.id}`;
    await lastCheck(a);
    if (e instanceof GatewayError && (e.code === "unreachable" || e.code === "credentials")) await noteProviderAnswer(accountId, e.code, message);
    return { status: a.status, checked: false, problem: message };
  }
  await noteProviderAnswer(accountId, "ok");
  // Past its time and not paid: the family may start again. A late confirmation is still accepted.
  if ((report.state === "not_found" && a.overdue) || (report.state === "pending" && a.stale)) report = { ...report, state: "expired" };
  const applied = await applyReport(a.id, report, "status_check");
  await lastCheck({ ...a, status: applied.status });
  return { ...applied, checked: true };
}

/** The automatic checks are used up without a final answer. Money may be behind this attempt, so a person has to look in the provider's portal. */
async function lastCheck(a: Attempt & { check_count: number }) {
  if (a.check_count <= CHECKS.length || !["created", "processing"].includes(a.status)) return;
  await sql.begin(async (tx) => {
    const [seen] = await tx`select 1 from payment_exceptions where intent_id = ${a.id} and kind = 'no_answer'`;
    if (!seen) await raise(tx, a, "no_answer", a.amount, `${a.gateway} gave no final answer in ${a.check_count} checks. Look this payment up in the provider’s portal, then ask the provider again under Payment attempts, or close it.`);
  });
}

/** Background look at attempts whose next check is due. Runs from the cron routes and after ordinary requests. */
export async function recheckDue(limit = 20) {
  const due = await asWorker(() => sql<{ id: string }[]>`select id from payment_intents where next_check_at <= now() and mode in ('sandbox','live') order by next_check_at limit ${limit}`);
  const seen: Record<string, number> = {};
  for (let i = 0; i < due.length; i += 4) {
    for (const r of await Promise.all(due.slice(i, i + 4).map((d) => recheckAttempt(d.id).catch((): Checked => ({ status: "error", checked: false }))))) {
      const key = r.checked ? r.status : "unanswered";
      seen[key] = (seen[key] ?? 0) + 1;
    }
  }
  return seen;
}

/**
 * Stores a provider callback that passed its signature check, once per distinct message, and finds the attempt it is about.
 * An order this school never created becomes an exception, because real money may be behind it.
 */
export async function recordNotification(schoolId: number, provider: string, source: "ipn" | "return", fields: Record<string, unknown>, r: ProviderReport) {
  const key = `${schoolId}:${source}:${r.reference ?? "?"}:${r.code}:${r.providerRef ?? ""}`.slice(0, 200);
  const [a] = r.reference ? await sql<{ id: string }[]>`select id from payment_intents where school_id = ${schoolId} and gateway = ${provider} and reference = ${r.reference}` : [];
  const [event] = await sql<{ id: number; fresh: boolean }[]>`
    insert into payment_webhook_events (provider, event_id, intent_id, signature_ok, payload, school_id, source)
    values (${provider.toLowerCase()}, ${key}, ${a?.id ?? null}, true, ${sql.json(maskPayload(fields))}, ${schoolId}, ${source})
    on conflict (provider, event_id) do update set received_at = now() returning id, (xmax = 0) as fresh`;
  if (!a && r.state === "paid") {
    await sql.begin(async (tx) => {
      const [made] = await tx`insert into payment_exceptions (school_id, kind, amount, provider, reference, detail)
        values (${schoolId}, 'unmatched', ${r.amountMinor === undefined ? null : fromMinorUnits(r.amountMinor)}, ${provider}, ${r.reference ?? r.providerRef ?? key}, 'The provider reported a payment this system did not start.')
        on conflict do nothing returning id`;
      if (made) await tellAccounts(tx, schoolId, "Online payment needs review: no matching payment attempt", `${provider} ${r.reference ?? r.providerRef ?? ""}`);
    });
  }
  return { attemptId: a?.id, eventId: event.id, fresh: event.fresh };
}
export const finishNotification = (eventId: number, outcome: string) => sql`update payment_webhook_events set outcome = ${outcome}, processed_at = now() where id = ${eventId}`;

// ── Transfers checked by a person ───────────────────────────────────

/** Earlier uses of a transfer reference at this school: posted ones block a second posting, open ones are shown as a warning. */
export const transferMatches = (q: Tx | typeof sql, schoolId: number, key: string, exceptId: string) => q<{ label: string; posted: boolean }[]>`
  select coalesce(p.receipt_no, i.reference) as label, i.status = 'succeeded' as posted from payment_intents i left join payments p on p.id = i.payment_id
    where i.school_id = ${schoolId} and i.transfer_key = ${key} and i.id <> ${exceptId} and i.status in ('processing','succeeded','review')
  union all select receipt_no, true from payments where school_id = ${schoolId} and status = 'completed' and method <> 'cash' and upper(regexp_replace(reference, '[^A-Za-z0-9]', '', 'g')) = ${key}
    and split_part(coalesce(online_key, ''), ':', 1) <> ${exceptId} order by posted desc limit 5`;

export type TransferResult = { ok: true; receipt?: string; excess: boolean } | { ok: false; error: string };
/** Posts a transfer an accountant found in the school's bank or wallet record. `seenBalance` is what the screen showed them. */
export async function confirmTransfer(id: string, schoolId: number, userId: number, p: { amount: string; receivedOn: string; reference: string; seenBalance: number }): Promise<TransferResult> {
  const key = transferKey(p.reference);
  try {
    return await sql.begin(async (tx): Promise<TransferResult> => {
      const [a] = await tx<Attempt[]>`select ${attemptColumns(tx)} from payment_intents where id = ${id} and school_id = ${schoolId} and mode = 'manual' for update`;
      if (!a || a.status !== "processing") return { ok: false, error: "transfer_done" };
      const [inv] = await tx<{ balance: number }[]>`select case when status in ('unpaid','partial','overdue') then greatest(amount - discount + fine - paid, 0) else 0 end as balance from invoices where id = ${a.invoice_id} for update`;
      if (Math.abs(Number(inv.balance) - p.seenBalance) > 0.004) return { ok: false, error: "balance_changed" };
      if ((await transferMatches(tx, schoolId, key, id)).some((m) => m.posted)) return { ok: false, error: "transfer_used" };
      await tx`update payment_intents set transfer_ref = ${p.reference}, transfer_key = ${key}, settled_on = ${p.receivedOn}, verified_by = ${userId}, verified_at = now(), checked_at = now(), net_amount = ${p.amount} where id = ${id}`;
      const r = await post(tx, { ...a, transfer_ref: p.reference, settled_on: p.receivedOn }, toMinorUnits(p.amount) ?? 0, p.reference, "staff", userId);
      return { ok: true, receipt: r.receipt, excess: r.reason === "excess" };
    });
  } catch (e) {
    // Two accountants confirming the same reference on two submissions: the database lets only one through.
    if ((e as { constraint_name?: string }).constraint_name === "payment_intents_transfer_once") return { ok: false, error: "transfer_used" };
    throw e;
  }
}

export async function rejectTransfer(id: string, schoolId: number, userId: number, reason: string): Promise<TransferResult> {
  return sql.begin(async (tx): Promise<TransferResult> => {
    const [a] = await tx<{ created_by: number | null; reference: string; amount: string; transfer_ref: string; invoice_no: string; student: boolean }[]>`
      update payment_intents p set status = 'failed', provider_message = ${reason}, verified_by = ${userId}, verified_at = now(), checked_at = now() from invoices i
      where p.id = ${id} and p.school_id = ${schoolId} and p.mode = 'manual' and p.status = 'processing' and i.id = p.invoice_id
      returning p.created_by, p.reference, p.amount::text, p.transfer_ref, i.invoice_no, exists (select 1 from users u where u.id = p.created_by and u.role = 'student') as student`;
    if (!a) return { ok: false, error: "transfer_done" };
    if (a.created_by) await tx`insert into notifications (user_id, title, body, link, category) values (${a.created_by}, 'Transfer not confirmed',
      ${`${pkr(Number(a.amount))} for invoice ${a.invoice_no} (reference ${a.transfer_ref}) could not be confirmed. Reason: ${reason}`}, ${`/${a.student ? "student" : "parent"}/fees/pay/${a.invoice_no}/pending?intent=${id}`}, 'fees')`;
    await audit(tx, schoolId, "payment.transfer_rejected", "payment_intent", id, { reference: a.reference, amount: a.amount, reason }, "warning", userId);
    return { ok: true, excess: false };
  });
}

// ── Refunds ─────────────────────────────────────────────────────────

/** Books a refund that has really happened: refund row, payment status, invoice balance and cash book, exactly once. */
export async function postRefund(tx: Tx, refundId: number, schoolId: number, by: { userId: number | null; decided?: boolean }, proof?: { ref?: string; note?: string }) {
  const [rf] = await tx<{ payment_id: number | null; exception_id: number | null; amount: number }[]>`
    update refunds set status = 'paid', confirmed_at = now(), confirmed_by = ${by.userId}, decided_by = case when ${Boolean(by.decided)} then ${by.userId} else decided_by end,
      provider_status = case when ${Boolean(proof)} then 'confirmed' else provider_status end, provider_ref = ${proof?.ref ?? ""}, provider_note = ${proof?.note ?? ""}
    where id = ${refundId} and school_id = ${schoolId} and status in ('pending','approved') returning payment_id, exception_id, amount::float`;
  if (!rf) return null;
  let label: string;
  if (rf.payment_id) {
    // A partial refund keeps the payment "completed" (its remaining amount still counts); only a full refund marks it refunded.
    const [p] = await tx<{ invoice_id: number | null; receipt_no: string }[]>`
      update payments set status = case when (select coalesce(sum(amount), 0) from refunds where payment_id = ${rf.payment_id} and status = 'paid') >= amount - 0.005 then 'refunded' else status end
      where id = ${rf.payment_id} and school_id = ${schoolId} returning invoice_id, receipt_no`;
    if (p?.invoice_id) await reopenInvoice(tx, p.invoice_id, schoolId, rf.amount);
    label = `Refund of ${p?.receipt_no ?? ""}`;
  } else {
    const [e] = await tx<{ reference: string }[]>`update payment_exceptions set status = 'resolved', resolution = 'refunded', reason = 'Refunded to the payer', resolved_by = ${by.userId}, resolved_at = now()
      where id = ${rf.exception_id} returning reference`;
    label = `Refund of money held from ${e?.reference ?? "an online payment"}`;
  }
  await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by) values (${schoolId}, school_today(${schoolId}), ${label}, 'out', ${rf.amount}, 'bank', 'refund', ${refundId}, ${by.userId})`;
  await tx`insert into notifications (user_id, title, body, link, category)
    select distinct i.created_by, 'Refund sent', ${`${pkr(rf.amount)} has been refunded to the account you paid from.`}, '/notifications', 'fees'
    from payment_intents i left join payment_exceptions e on e.intent_id = i.id where i.created_by is not null and (i.payment_id = ${rf.payment_id} or e.id = ${rf.exception_id})`;
  return rf;
}

export async function reopenInvoice(tx: Tx, invoiceId: number, schoolId: number, amount: number) {
  await tx`update invoices set paid = greatest(paid - ${amount}, 0),
    status = case when status = 'void' then status when paid - ${amount} <= 0 then (case when due_on < school_today(${schoolId}) then 'overdue' else 'unpaid' end) else 'partial' end
    where id = ${invoiceId} and school_id = ${schoolId}`;
}

type RefundAttempt = { school_id: number; account_id: number | null; gateway: string; mode: string; merchant_id: string; reference: string; method: string };
/** The gateway attempt whose money a refund returns; undefined for counter and demo payments. */
export async function refundAttempt(tx: Tx | typeof sql, refundId: number) {
  const [a] = await tx<RefundAttempt[]>`
    select i.school_id, i.account_id, i.gateway, i.mode, i.merchant_id, coalesce(i.reference, i.id) as reference, i.method from refunds r
    left join payment_exceptions e on e.id = r.exception_id left join payments p on p.id = r.payment_id
    join payment_intents i on i.id = coalesce(e.intent_id, split_part(p.online_key, ':', 1)) and i.school_id = r.school_id
    where r.id = ${refundId} and i.mode <> 'demo'`;
  return a;
}

/** Sends an approved refund to the provider. The caller has moved it to "sending", which only one request can do. */
export async function sendRefund(refundId: number, schoolId: number, userId: number): Promise<RefundResult["state"]> {
  const [r] = await sql<{ amount: string }[]>`select amount::text from refunds where id = ${refundId} and school_id = ${schoolId} and provider_status = 'sending'`;
  const a = await refundAttempt(sql, refundId);
  const { gateway, problem } = a ? await gatewayForAttempt(a) : { gateway: null, problem: "The original payment attempt was not found." };
  const result: RefundResult = !r || !a || !gateway ? { state: "failed", message: problem ?? "The refund could not be prepared." }
    : await gateway.requestRefund({ reference: a.reference, amountMinor: toMinorUnits(r.amount) ?? 0, method: a.method }).catch((): RefundResult => ({ state: "unknown", message: "The provider’s answer could not be read." }));
  if (result.state === "confirmed") await sql.begin((tx) => postRefund(tx, refundId, schoolId, { userId }, { ref: result.providerRef, note: result.message }));
  else await sql`update refunds set provider_status = ${result.state}, provider_note = ${result.message} where id = ${refundId} and provider_status = 'sending'`;
  await audit(sql, schoolId, `refund.provider_${result.state}`, "refund", String(refundId), { message: result.message, ref: result.providerRef }, result.state === "confirmed" ? "info" : "warning", userId);
  return result.state;
}

/** Takes a posted payment back out of the books: used for counter corrections and lost disputes. */
export async function reverseReceipt(tx: Tx, paymentId: number, schoolId: number, reason: string, userId: number) {
  const [p] = await tx<{ id: number; invoice_id: number | null; amount: number; method: string; receipt_no: string }[]>`
    update payments set status = 'reversed', reversal_reason = ${reason} where id = ${paymentId} and school_id = ${schoolId} and status = 'completed'
      and not exists (select 1 from refunds r where r.payment_id = payments.id and r.status in ('pending','approved'))
    returning id, invoice_id, (amount - coalesce((select sum(r.amount) from refunds r where r.payment_id = payments.id and r.status = 'paid'), 0))::float as amount, method, receipt_no`;
  if (!p) return null;
  if (p.invoice_id) await reopenInvoice(tx, p.invoice_id, schoolId, p.amount);
  await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by)
    values (${schoolId}, school_today(${schoolId}), ${`Reversal of ${p.receipt_no}`}, 'out', ${p.amount}, ${p.method === "cash" ? "cash" : "bank"}, 'reversal', ${p.id}, ${userId})`;
  return p;
}

// ── Exceptions ──────────────────────────────────────────────────────

export type Resolution = "apply" | "refund" | "post" | "reverse" | "close";
/** What staff may do with each kind of exception. */
export const RESOLUTIONS: Record<ExceptionKind, Resolution[]> = {
  excess: ["apply", "refund", "close"], amount_mismatch: ["post", "close"], amount_unconfirmed: ["post", "close"],
  merchant_mismatch: ["close"], currency_mismatch: ["close"], reference_mismatch: ["close"], duplicate_reference: ["post", "close"], unmatched: ["close"],
  dispute: ["reverse", "close"], provider_refund: ["reverse", "close"], provider_reversal: ["reverse", "close"], no_answer: ["close"],
};

export async function resolveException(id: number, schoolId: number, userId: number, action: Resolution, reason: string): Promise<{ ok: true; note: string } | { ok: false; error: string }> {
  return sql.begin(async (tx) => {
    // The attempt is locked before the exception, the same order applyReport uses.
    await tx`select 1 from payment_intents where id = (select intent_id from payment_exceptions where id = ${id} and school_id = ${schoolId}) for update`;
    const [e] = await tx<{ kind: ExceptionKind; amount: string | null; intent_id: string | null; reference: string }[]>`
      select kind, amount::text, intent_id, reference from payment_exceptions where id = ${id} and school_id = ${schoolId} and status = 'open' for update`;
    if (!e) return { ok: false, error: "done" } as const;
    if (!RESOLUTIONS[e.kind].includes(action)) return { ok: false, error: "action" } as const;
    const [refunding] = await tx`select 1 from refunds where exception_id = ${id} and status in ('pending','approved')`;
    if (refunding) return { ok: false, error: "refunding" } as const;
    const [a] = e.intent_id ? await tx<Attempt[]>`select ${attemptColumns(tx)} from payment_intents where id = ${e.intent_id}` : [];
    const close = (resolution: string) => tx`update payment_exceptions set status = 'resolved', resolution = ${resolution}, reason = ${reason}, resolved_by = ${userId}, resolved_at = now() where id = ${id}`;
    let note = "The exception was closed.";

    if (action === "refund") {
      await tx`insert into refunds (school_id, exception_id, amount, reason, status, requested_by) values (${schoolId}, ${id}, ${e.amount}, ${reason}, 'pending', ${userId})`;
      await tx`insert into notifications (user_id, title, body, link) select id, 'Refund needs approval', ${`${e.reference}: ${reason}`}, '/accountant/refunds' from users where school_id = ${schoolId} and role = 'school_admin' and status = 'active'`;
      note = "A refund was requested. It needs approval, and this exception closes when the money has gone back.";
    } else if (action === "apply" && a) {
      const [{ student_id }] = await tx<{ student_id: number }[]>`select student_id from invoices where id = ${a.invoice_id}`;
      const open = await tx<{ id: number; balance: number }[]>`select id, (amount - discount + fine - paid) as balance from invoices
        where student_id = ${student_id} and school_id = ${schoolId} and status in ('unpaid','partial','overdue') and amount - discount + fine - paid > 0 order by due_on, id for update`;
      const held = Number(e.amount), due = open.reduce((s, i) => s + Number(i.balance), 0);
      if (due <= 0) return { ok: false, error: "nothing_due" } as const;
      const plan = allocatePayment(open, Math.min(held, due));
      if ("error" in plan) return { ok: false, error: "nothing_due" } as const;
      const receipts: string[] = [];
      for (const line of plan.lines) {
        const key = `${a.id}:extra:${line.id}:${id}`;
        receipts.push((await postOnlinePayment(tx, { schoolId, invoiceId: line.id, studentId: student_id, amount: line.apply.toFixed(2), reference: a.provider_ref ?? a.transfer_ref ?? e.reference, gateway: a.gateway, key, userId })).receipt);
      }
      const used = Math.min(held, due), left = Math.round((held - used) * 100) / 100;
      await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by)
        values (${schoolId}, school_today(${schoolId}), ${`Held online money used for ${receipts.join(", ")}`}, 'out', ${used}, 'bank', 'online_excess', ${id}, ${userId})`;
      await close(`applied:${receipts.join(",")}`);
      if (left > 0) await tx`insert into payment_exceptions (school_id, intent_id, kind, amount, provider, reference, detail) values (${schoolId}, ${a.id}, 'excess', ${left}, ${a.gateway}, ${e.reference}, ${`Left over after ${receipts.join(", ")}.`})`;
      note = `Posted as ${receipts.join(", ")}.${left > 0 ? ` ${pkr(left)} is still held.` : ""}`;
    } else if (action === "post" && a) {
      if (a.status !== "review") return { ok: false, error: "done" } as const;
      await close("posted");
      const done = await post(tx, a, toMinorUnits(e.amount ?? a.amount) ?? 0, a.provider_ref ?? a.transfer_ref ?? a.reference ?? a.id, "review", userId);
      note = done.receipt ? `Posted as ${done.receipt}.` : "Posted as money above the balance.";
    } else if (action === "reverse" && a) {
      const taken: string[] = [];
      for (const p of await tx<{ id: number }[]>`select id from payments where school_id = ${schoolId} and split_part(online_key, ':', 1) = ${a.id} and status = 'completed'`) {
        const r = await reverseReceipt(tx, p.id, schoolId, reason, userId);
        if (!r) return { ok: false, error: "refunding" } as const;
        taken.push(r.receipt_no);
      }
      if (!taken.length) return { ok: false, error: "no_receipt" } as const;
      await close(`reversed:${taken.join(",")}`);
      note = `${taken.join(", ")} was reversed and the invoice reopened.`;
    } else {
      await close("closed");
      // Money that was never posted: let the family use the invoice again.
      if (a?.status === "review") await tx`update payment_intents set status = 'failed', provider_message = 'Closed by the accounts office after review.' where id = ${a.id}`;
    }
    await audit(tx, schoolId, `payment.exception_${action}`, "payment_exception", String(id), { kind: e.kind, amount: e.amount, reason, ref: e.reference }, "warning", userId);
    return { ok: true, note } as const;
  });
}
