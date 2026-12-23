import "server-only";
import type { UploadStatus } from "../upload-rules";
import { sql } from "../db";
import { JAZZCASH_METHODS } from "../gateways/jazzcash";
import type { ExceptionKind } from "../online-payments";
import { dateIn, idParam, oneOf, param, readRange, timeIn, type RangeFilter, type SearchParams } from "../school-filters";

export const VIEWS = [["payments", "Transactions"], ["transfers", "Transfers to verify"], ["attempts", "Payment attempts"], ["exceptions", "Exceptions"], ["refunds", "Refund review"]] as const;
export type View = (typeof VIEWS)[number][0];
/** The day money was collected from the family and the day the provider paid it to the school are different facts. */
export const BASES = [["collected", "Collection date"], ["settled", "Settlement date"]] as const;
export const PAYMENT_STATES = [["pending", "Not matched yet"], ["matched", "Matched with statement"], ["unsettled", "Awaiting settlement"], ["settled", "Settled by provider"], ["refunded", "Refunded, fully or partly"], ["reversed", "Reversed"]] as const;
export const ATTEMPT_STATES = [["open", "Awaiting confirmation"], ["review", "Under review"], ["succeeded", "Paid"], ["failed", "Failed"], ["cancelled", "Cancelled"], ["expired", "Expired"]] as const;
export const TRANSFER_STATES = [["succeeded", "Confirmed"], ["failed", "Rejected"]] as const;
export const CHANNELS: Record<string, string> = { ...JAZZCASH_METHODS, MA: "Easypaisa wallet", bank_transfer: "Bank transfer, sent by family", wallet_transfer: "Wallet transfer, sent by family", bank: "Bank transfer, at school", card: "Card at school", online: "Online, other" };

export type ReconFilter = { view: View; basis: "collected" | "settled"; range: RangeFilter; state?: string; provider?: string; method?: string; student?: string; invoice?: string; q?: string; studentId?: number };

export async function readRecon(schoolId: number, sp: SearchParams): Promise<ReconFilter> {
  const view = oneOf(sp, "view", VIEWS.map(([k]) => k)) ?? "payments";
  const text = (key: string) => param(sp, key)?.slice(0, 80);
  return {
    view, range: await readRange(schoolId, sp, view === "exceptions" || view === "transfers" ? "all" : "this_month"), basis: (view === "payments" && oneOf(sp, "basis", ["settled"] as const)) || "collected",
    state: oneOf(sp, "state", (view === "attempts" ? ATTEMPT_STATES : view === "transfers" ? TRANSFER_STATES : view === "exceptions" ? ([["resolved", ""]] as const) : PAYMENT_STATES).map(([k]) => k)),
    provider: text("provider"), method: oneOf(sp, "method", Object.keys(CHANNELS)), student: text("student"), invoice: text("invoice"), q: text("q"), studentId: idParam(sp, "sid"),
  };
}
const like = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

export type ReconRow = {
  id: number; receipt_no: string; reference: string; order_ref: string | null; attempt_id: string | null; mode: string | null; gateway: string | null; account: string | null; channel: string; amount: number; refunded: number;
  received_at: string; reconciled: boolean; status: string; invoice_no: string | null; student: string; admission_no: string; fee: number | null; net: number | null; settled_on: string | null;
};
export type ReconTotals = { count: number; collected: number; refunded: number; fee: number; net: number; fee_known: number; unsettled: number; unmatched: number; unmatched_value: number };

function paymentRows(schoolId: number, f: ReconFilter) {
  // One confirmed attempt can become several receipts (money moved to other invoices); its fee is shown on the first only.
  const state = { pending: sql`and not x.reconciled and x.status = 'completed'`, matched: sql`and x.reconciled`, unsettled: sql`and x.attempt_id is not null and x.mode <> 'demo' and x.settled_on is null and x.status = 'completed'`,
    settled: sql`and x.settled_on is not null`, refunded: sql`and x.refunded > 0`, reversed: sql`and x.status = 'reversed'` }[f.state ?? ""] ?? sql``;
  return sql`with x as (
    select p.id, p.receipt_no, p.reference, i.reference as order_ref, i.id as attempt_id, i.mode, p.gateway, nullif(i.account_label, '') as account, coalesce(nullif(i.method, ''), p.method) as channel, p.amount, p.received_at, p.reconciled, p.status,
      inv.invoice_no, s.full_name as student, s.admission_no, case when i.payment_id = p.id then i.gateway_fee end as fee, case when i.payment_id = p.id then i.net_amount end as net, i.settled_on,
      coalesce((select sum(r.amount) from refunds r where r.payment_id = p.id and r.status = 'paid'), 0) as refunded
    from payments p join students s on s.id = p.student_id left join invoices inv on inv.id = p.invoice_id
    left join payment_intents i on i.id = split_part(p.online_key, ':', 1) and i.school_id = p.school_id
    where p.school_id = ${schoolId} and p.method in ('online','card','bank')
      ${f.provider ? sql`and p.gateway = ${f.provider}` : sql``}
      ${f.basis === "settled" ? sql`and i.settled_on is not null ${dateIn(sql`i.settled_on`, f.range)}` : timeIn(sql`p.received_at`, f.range)}
      ${f.student ? sql`and (s.full_name ilike ${like(f.student)} or s.admission_no ilike ${like(f.student)})` : sql``}
      ${f.invoice ? sql`and inv.invoice_no ilike ${like(f.invoice)}` : sql``}
      ${f.q ? sql`and (p.reference ilike ${like(f.q)} or i.reference ilike ${like(f.q)} or p.receipt_no ilike ${like(f.q)})` : sql``}),
    found as (select * from x where true ${state} ${f.method ? sql`and x.channel = ${f.method}` : sql``})`;
}

export async function reconPayments(schoolId: number, f: ReconFilter, page = 1, pageSize = 50) {
  const [totals] = await sql<ReconTotals[]>`${paymentRows(schoolId, f)} select count(*)::int as count, coalesce(sum(amount) filter (where status <> 'reversed'), 0) as collected, coalesce(sum(refunded), 0) as refunded,
    coalesce(sum(fee), 0) as fee, coalesce(sum(net), 0) as net, count(fee)::int as fee_known, coalesce(sum(amount) filter (where attempt_id is not null and mode <> 'demo' and settled_on is null and status = 'completed'), 0) as unsettled,
    count(*) filter (where not reconciled and status = 'completed')::int as unmatched, coalesce(sum(amount) filter (where not reconciled and status = 'completed'), 0) as unmatched_value from found`;
  const rows = await sql<ReconRow[]>`${paymentRows(schoolId, f)} select *, received_at::text as received_at, settled_on::text as settled_on from found order by found.received_at desc, id desc limit ${pageSize} offset ${(page - 1) * pageSize}`;
  return { rows, totals };
}

export type AttemptRow = {
  id: string; reference: string; provider_ref: string | null; gateway: string; account: string | null; set_aside: boolean; transfer_ref: string | null; mode: string; method: string; amount: number; confirmed_amount: number | null; status: string; created_at: string; checked_at: string | null; next_check_at: string | null;
  provider_code: string; provider_message: string; invoice_no: string; student: string; admission_no: string; receipt_no: string | null; fee: number | null; net: number | null; settled_on: string | null; provider_says_paid: boolean; count: number;
};
export async function reconAttempts(schoolId: number, f: ReconFilter, page = 1, pageSize = 50) {
  return sql<AttemptRow[]>`
    select a.id, coalesce(a.reference, a.id) as reference, a.provider_ref, a.gateway, nullif(a.account_label, '') as account, a.set_aside_at is not null as set_aside, a.transfer_ref, a.mode, a.method, a.amount, a.confirmed_amount, a.status, a.created_at::text, a.checked_at::text, a.next_check_at::text, a.provider_code, a.provider_message,
      i.invoice_no, s.full_name as student, s.admission_no, p.receipt_no, a.gateway_fee as fee, a.net_amount as net, a.settled_on::text, count(*) over ()::int as count,
      a.status not in ('succeeded','review') and exists (select 1 from payment_webhook_events e where e.intent_id = a.id and e.school_id = a.school_id and e.signature_ok and e.payload->>'pp_ResponseCode' in ('000','121')) as provider_says_paid
    from payment_intents a join invoices i on i.id = a.invoice_id join students s on s.id = i.student_id left join payments p on p.id = a.payment_id
    where a.school_id = ${schoolId} ${timeIn(sql`a.created_at`, f.range)}
      ${f.state === "open" ? sql`and a.status in ('created','processing')` : f.state ? sql`and a.status = ${f.state}` : sql``}
      ${f.provider ? sql`and a.gateway = ${f.provider}` : sql``} ${f.method ? sql`and a.method = ${f.method}` : sql``}
      ${f.student ? sql`and (s.full_name ilike ${like(f.student)} or s.admission_no ilike ${like(f.student)})` : sql``}
      ${f.invoice ? sql`and i.invoice_no ilike ${like(f.invoice)}` : sql``}
      ${f.q ? sql`and (a.reference ilike ${like(f.q)} or a.provider_ref ilike ${like(f.q)} or a.transfer_ref ilike ${like(f.q)} or a.id = ${f.q})` : sql``}
    order by provider_says_paid desc, a.created_at desc limit ${pageSize} offset ${(page - 1) * pageSize}`;
}

export type ExceptionRow = {
  id: number; kind: ExceptionKind; amount: number | null; provider: string; reference: string; detail: string; status: string; resolution: string; reason: string; created_at: string; resolved_at: string | null; resolver: string | null;
  intent_id: string | null; invoice_no: string | null; student: string | null; receipt_no: string | null; other_due: number; refund_status: string | null; count: number;
};
export async function reconExceptions(schoolId: number, f: ReconFilter, page = 1, pageSize = 50) {
  return sql<ExceptionRow[]>`
    select e.id, e.kind, e.amount, e.provider, e.reference, e.detail, e.status, e.resolution, e.reason, e.created_at::text, e.resolved_at::text, u.name as resolver, e.intent_id, i.invoice_no, s.full_name as student, p.receipt_no,
      coalesce((select sum(o.amount - o.discount + o.fine - o.paid) from invoices o where o.student_id = i.student_id and o.school_id = e.school_id and o.status in ('unpaid','partial','overdue')), 0) as other_due,
      (select r.status from refunds r where r.exception_id = e.id and r.status in ('pending','approved') limit 1) as refund_status, count(*) over ()::int as count
    from payment_exceptions e left join payment_intents a on a.id = e.intent_id left join invoices i on i.id = a.invoice_id left join students s on s.id = i.student_id left join payments p on p.id = a.payment_id left join users u on u.id = e.resolved_by
    where e.school_id = ${schoolId} and e.status = ${f.state === "resolved" ? "resolved" : "open"} ${timeIn(sql`e.created_at`, f.range)}
      ${f.provider ? sql`and e.provider = ${f.provider}` : sql``}
      ${f.student ? sql`and (s.full_name ilike ${like(f.student)} or s.admission_no ilike ${like(f.student)})` : sql``}
      ${f.invoice ? sql`and i.invoice_no ilike ${like(f.invoice)}` : sql``}
      ${f.q ? sql`and (e.reference ilike ${like(f.q)} or a.provider_ref ilike ${like(f.q)})` : sql``}
    order by e.created_at desc limit ${pageSize} offset ${(page - 1) * pageSize}`;
}

export type TransferRow = {
  id: string; reference: string; gateway: string; account: string | null; method: string; amount: number; confirmed_amount: number | null; status: string; created_at: string; sent_at: string; transfer_ref: string; transferred_on: string;
  settled_on: string | null; provider_message: string; verified_at: string | null; verifier: string | null; payer: string | null; proof: string | null; proof_status: UploadStatus | null; proof_removed: boolean; invoice_no: string; balance: number; student: string; admission_no: string; receipt_no: string | null;
  matches: { label: string; posted: boolean }[]; count: number;
};
/** Transfers families say they made. Oldest first while they wait, newest first once decided. */
export async function reconTransfers(schoolId: number, f: ReconFilter, page = 1, pageSize = 50) {
  return sql<TransferRow[]>`
    select a.id, a.reference, a.gateway, nullif(a.account_label, '') as account, a.method, a.amount, a.confirmed_amount, a.status, a.created_at::text, a.sent_at::text, a.transfer_ref, a.transferred_on::text, a.settled_on::text, a.provider_message,
      a.verified_at::text, v.name as verifier, u.name as payer, f.name as proof, fu.status as proof_status, fu.removed_at is not null as proof_removed, i.invoice_no, s.full_name as student, s.admission_no, p.receipt_no, count(*) over ()::int as count,
      case when i.status in ('unpaid','partial','overdue') then greatest(i.amount - i.discount + i.fine - i.paid, 0) else 0 end as balance,
      coalesce((select json_agg(json_build_object('label', m.label, 'posted', m.posted)) from (
        select coalesce(mp.receipt_no, m.reference) as label, m.status = 'succeeded' as posted from payment_intents m left join payments mp on mp.id = m.payment_id
          where m.school_id = a.school_id and m.transfer_key = a.transfer_key and m.id <> a.id and m.status in ('processing','succeeded','review')
        union all select o.receipt_no, true from payments o where o.school_id = a.school_id and o.status = 'completed' and o.method <> 'cash' and split_part(coalesce(o.online_key, ''), ':', 1) <> a.id
          and upper(regexp_replace(o.reference, '[^A-Za-z0-9]', '', 'g')) = a.transfer_key
          and not exists (select 1 from payment_intents x where x.payment_id = o.id and x.transfer_key = a.transfer_key) limit 5) m), '[]'::json) as matches
    from payment_intents a join invoices i on i.id = a.invoice_id join students s on s.id = i.student_id left join payments p on p.id = a.payment_id left join users v on v.id = a.verified_by left join users u on u.id = a.created_by
      left join payment_proofs f on f.intent_id = a.id left join uploads fu on fu.id = f.upload_id
    where a.school_id = ${schoolId} and a.mode = 'manual' and a.status = ${f.state ?? "processing"} ${timeIn(sql`a.sent_at`, f.range)}
      ${f.provider ? sql`and a.gateway = ${f.provider}` : sql``} ${f.method ? sql`and a.method = ${f.method}` : sql``}
      ${f.student ? sql`and (s.full_name ilike ${like(f.student)} or s.admission_no ilike ${like(f.student)})` : sql``}
      ${f.invoice ? sql`and i.invoice_no ilike ${like(f.invoice)}` : sql``}
      ${f.q ? sql`and (a.reference ilike ${like(f.q)} or a.transfer_ref ilike ${like(f.q)})` : sql``}
    order by ${f.state ? sql`a.verified_at desc nulls last` : sql`a.sent_at`}, a.id limit ${pageSize} offset ${(page - 1) * pageSize}`;
}

export async function reconCounts(schoolId: number) {
  const [c] = await sql<{ exceptions: number; open_attempts: number; transfers: number; refunds: number; held: number; late: number }[]>`
    select (select count(*) from payment_exceptions where school_id = ${schoolId} and status = 'open')::int as exceptions,
      (select count(*) from payment_intents where school_id = ${schoolId} and mode in ('sandbox','live') and status in ('processing','review'))::int as open_attempts,
      (select count(*) from payment_intents where school_id = ${schoolId} and mode in ('sandbox','live') and status in ('created','processing') and next_check_at < now() - interval '30 minutes')::int as late,
      (select count(*) from payment_intents where school_id = ${schoolId} and mode = 'manual' and status = 'processing')::int as transfers,
      (select count(*) from refunds where school_id = ${schoolId} and (status = 'pending' or (status = 'approved' and provider_status <> '')))::int as refunds,
      (select coalesce(sum(amount), 0) from payment_exceptions where school_id = ${schoolId} and status = 'open' and kind = 'excess') as held`;
  return c;
}
