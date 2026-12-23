import "server-only";
import { sql } from "../db";

/** One payment, whichever reference staff start from: the family's checkout or transfer, or a payment taken at the counter. */
export type Trace = {
  attempt_id: string | null; reference: string | null; gateway: string; mode: string | null; status: string; amount: number; provider_ref: string | null; transfer_ref: string | null;
  started_at: string; student: string; admission_no: string; invoice_no: string | null; receipts: string[]; payment_ids: number[]; next_check_at: string | null;
};
export type Step = { at: string; title: string; detail: string; link: string | null; problem: boolean };

const LIMIT = 20;

/** Finds payments by receipt, payment reference, provider reference, transfer reference, bank reference or invoice number. */
export async function findTraces(schoolId: number, q: string) {
  const key = q.trim().slice(0, 80), plain = key.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (key.length < 3) return [];
  return sql<Trace[]>`
    with paid as (
      select p.id, i.id as attempt_id from payments p left join payment_intents i on i.id = split_part(p.online_key, ':', 1) and i.school_id = p.school_id
      where p.school_id = ${schoolId} and (upper(p.receipt_no) = upper(${key}) or upper(p.reference) = upper(${key}) or p.invoice_id in (select id from invoices where school_id = ${schoolId} and upper(invoice_no) = upper(${key})))),
    attempts as (
      select id from payment_intents where school_id = ${schoolId} and (id = ${key} or upper(reference) = upper(${key}) or upper(provider_ref) = upper(${key}) or (transfer_key = ${plain} and ${plain} <> '')
        or invoice_id in (select id from invoices where school_id = ${schoolId} and upper(invoice_no) = upper(${key})))
      union select attempt_id from paid where attempt_id is not null)
    select a.id as attempt_id, coalesce(a.reference, a.id) as reference, a.gateway, a.mode, a.status, a.amount, a.provider_ref, a.transfer_ref, a.created_at::text as started_at, s.full_name as student, s.admission_no, i.invoice_no,
      coalesce(r.receipts, '{}') as receipts, coalesce(r.ids, '{}') as payment_ids, a.next_check_at::text
    from attempts x join payment_intents a on a.id = x.id join invoices i on i.id = a.invoice_id join students s on s.id = i.student_id
    left join lateral (select array_agg(p.receipt_no order by p.id) as receipts, array_agg(p.id order by p.id) as ids from payments p where p.school_id = a.school_id and split_part(p.online_key, ':', 1) = a.id) r on true
    union all
    select null, nullif(p.reference, ''), coalesce(nullif(p.gateway, ''), p.method), null, p.status, p.amount, null, null, p.received_at::text, s.full_name, s.admission_no, i.invoice_no, array[p.receipt_no], array[p.id], null
    from paid x join payments p on p.id = x.id join students s on s.id = p.student_id left join invoices i on i.id = p.invoice_id where x.attempt_id is null
    order by started_at desc limit ${LIMIT}`;
}

/** Everything recorded about one payment, oldest first. Every step is read from the record that caused it. */
export async function traceSteps(schoolId: number, t: Trace) {
  const id = t.attempt_id ?? "", ids = t.payment_ids;
  return sql<Step[]>`
    select at::text, title, detail, link, problem from (
      select a.created_at as at, 1 as n, case when a.mode = 'manual' then 'Family chose to send a transfer' else 'Checkout started' end as title,
        concat_ws(' · ', a.gateway, nullif(a.account_label, ''), 'Rs ' || a.amount, 'invoice ' || i.invoice_no, u.name) as detail, '/invoices/' || i.invoice_no as link, false as problem
        from payment_intents a join invoices i on i.id = a.invoice_id left join users u on u.id = a.created_by where a.id = ${id} and a.school_id = ${schoolId}
      union all select a.sent_at, 2, case when a.mode = 'manual' then 'Transfer reference submitted' else 'Family sent to the provider' end, coalesce(a.transfer_ref, a.reference, ''), null, false from payment_intents a where a.id = ${id} and a.school_id = ${schoolId} and a.sent_at is not null
      union all select e.received_at, 3, case when e.source = 'return' then 'Family returned from the provider' else 'Message from the provider' end, concat_ws(' · ', case when e.signature_ok then 'signature correct' else 'signature wrong, ignored' end, e.outcome), null, not e.signature_ok
        from payment_webhook_events e where e.intent_id = ${id} and e.school_id = ${schoolId}
      union all select a.checked_at, 4, case when a.mode = 'manual' then 'Checked by the accounts office' else 'Last asked the provider' end, concat_ws(' · ', nullif(a.provider_message, ''), nullif(a.provider_code, ''), v.name), null, false
        from payment_intents a left join users v on v.id = a.verified_by where a.id = ${id} and a.school_id = ${schoolId} and a.checked_at is not null
      union all select a.confirmed_at, 5, 'Money confirmed', concat_ws(' · ', 'Rs ' || a.confirmed_amount, a.provider_ref), null, a.confirmed_amount is distinct from a.amount from payment_intents a where a.id = ${id} and a.school_id = ${schoolId} and a.confirmed_at is not null
      union all select x.created_at, 6, 'Needs review: ' || replace(x.kind, '_', ' '), x.detail, '/accountant/reconciliation?view=exceptions&q=' || x.reference, x.status = 'open' from payment_exceptions x where x.intent_id = ${id} and x.school_id = ${schoolId}
      union all select x.resolved_at, 9, 'Review closed: ' || replace(x.kind, '_', ' '), concat_ws(' · ', x.reason, u.name), null, false from payment_exceptions x left join users u on u.id = x.resolved_by where x.intent_id = ${id} and x.school_id = ${schoolId} and x.resolved_at is not null
      union all select p.received_at, 7, 'Receipt ' || p.receipt_no, concat_ws(' · ', 'Rs ' || p.amount, i.invoice_no, u.name, case when p.status = 'reversed' then 'reversed: ' || p.reversal_reason end), '/receipts/' || p.receipt_no, p.status = 'reversed'
        from payments p left join invoices i on i.id = p.invoice_id left join users u on u.id = p.received_by where p.id = any(${ids}::int[]) and p.school_id = ${schoolId}
      union all select c.created_at, 8, 'Cash book entry', concat_ws(' · ', to_char(c.entry_date, 'DD Mon YYYY'), c.direction, 'Rs ' || c.amount, c.account, c.description), '/accountant/cash-book?date=' || c.entry_date, false
        from cash_book c where c.school_id = ${schoolId} and ((c.ref_type in ('payment','reversal') and c.ref_id = any(${ids}::int[])) or (c.ref_type = 'refund' and c.ref_id in (select id from refunds where payment_id = any(${ids}::int[]))))
      union all select coalesce(r.confirmed_at, r.sent_at, r.created_at), 10, 'Refund ' || r.status, concat_ws(' · ', 'Rs ' || r.amount, r.reason, nullif(r.provider_ref, '')), '/accountant/refunds', r.status in ('pending','approved')
        from refunds r left join payment_exceptions x on x.id = r.exception_id where r.school_id = ${schoolId} and (r.payment_id = any(${ids}::int[]) or x.intent_id = ${id})
      union all select a.settled_on::timestamp + interval '12 hours', 11, case when a.mode = 'manual' then 'Money in the school’s account' else 'Settled to the school by the provider' end,
        concat_ws(' · ', to_char(a.settled_on, 'DD Mon YYYY'), 'fee Rs ' || a.gateway_fee, 'net Rs ' || a.net_amount), null, false from payment_intents a where a.id = ${id} and a.school_id = ${schoolId} and a.settled_on is not null
    ) s where at is not null order by s.at, n`;
}
