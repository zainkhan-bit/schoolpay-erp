import "server-only";
import { sql } from "../db";
import { dateIn, dayStart, idParam, oneOf, param, readRange, sectionOn, timeIn, type RangeFilter, type SearchParams } from "../school-filters";
import { listClasses, listSectionsWithClass } from "./students";

/** What the date range is compared with. Each answers a different question, so the screen always names the one in use. */
export const FEE_BASES = [["due", "Due date"], ["paid", "Payment date"], ["balance", "Balance at end of range"]] as const;
export type FeeBasis = (typeof FEE_BASES)[number][0];
export const FEE_STATUSES = [["paid", "Paid in full"], ["unpaid", "Unpaid (nothing received)"], ["partial", "Partially paid"], ["overdue", "Overdue"], ["open", "Not fully paid"]] as const;
export type FeeStatus = (typeof FEE_STATUSES)[number][0];

export type FeeFilter = {
  basis: FeeBasis; status?: FeeStatus; classId?: number; sectionId?: number; q?: string; range: RangeFilter;
  /** Balance basis: the day balances are worked out for. */
  asOf: string;
};

export async function readFeeFilter(schoolId: number, sp: SearchParams) {
  const [read, classes, sections] = await Promise.all([readRange(schoolId, sp), listClasses(schoolId), listSectionsWithClass(schoolId)]);
  const classId = classes.find((c) => c.id === idParam(sp, "class"))?.id;
  const sectionId = sections.find((s) => s.id === idParam(sp, "section") && (!classId || s.class_id === classId))?.id;
  const basis = oneOf(sp, "basis", FEE_BASES.map(([k]) => k)) ?? "due";
  // For balances the year picks the invoices and the range only sets the day, so last year's invoices can be checked at
  // the end of last month: the two don't have to overlap.
  const range = basis === "balance" ? { ...read, from: read.range.from, to: read.range.to, none: Boolean(read.range.error), error: read.range.error } : read;
  const filter: FeeFilter = {
    basis, status: oneOf(sp, "status", FEE_STATUSES.map(([k]) => k)),
    classId, sectionId, q: param(sp, "q")?.slice(0, 80), range,
    // a balance can't be known for a day that hasn't ended yet, so future ends mean today
    asOf: range.to && range.to < range.today ? range.to : range.today,
  };
  return { filter, classes, sections };
}

export type FeeRow = {
  id: number; invoice_id: number | null; invoice_no: string | null; period: string | null; student_id: number; student: string; admission_no: string; class_label: string;
  issued_on: string | null; due_on: string | null; billed: number; paid: number; balance: number; state: "paid" | "unpaid" | "partial" | "overdue" | null;
  /** Payment basis only. */
  receipt_no: string | null; method: string | null; received_on: string | null; received: number; refunded: number;
};
export type FeeTotals = { count: number; billed: number; paid: number; balance: number; overdue: number; students: number; received: number; refunded: number };

/** Invoices with the amounts that applied on `asOf`, rebuilt from the append-only finance log, receipts and the cash book. */
function invoicesAsOf(schoolId: number, f: FeeFilter) {
  const end = dayStart(f.asOf, f.range.timezone, 1);
  return sql`
    moved as (
      -- net money received after the day; reversals and refunds take money back on the day they were entered
      select invoice_id, sum(amount) as amount from (
        select p.invoice_id, p.amount from payments p where p.school_id = ${schoolId} and p.status in ('completed','refunded','reversed') and p.received_at >= ${end}
        union all
        select p.invoice_id, -cb.amount from cash_book cb join payments p on p.id = cb.ref_id
          where cb.school_id = ${schoolId} and cb.ref_type = 'reversal' and cb.created_at >= ${end} and p.school_id = ${schoolId}
        union all
        select p.invoice_id, -cb.amount from cash_book cb join refunds r on r.id = cb.ref_id join payments p on p.id = r.payment_id
          where cb.school_id = ${schoolId} and cb.ref_type = 'refund' and cb.created_at >= ${end} and p.school_id = ${schoolId}
      ) m where invoice_id is not null group by invoice_id),
    later as (
      -- first change logged after the day: its "before" copy is the invoice as it stood that night
      select distinct on (entity_id) entity_id, before from finance_events
      where school_id = ${schoolId} and entity = 'invoice' and before is not null and created_at >= ${end} order by entity_id, created_at, id),
    inv as (
      select i.id, i.invoice_no, i.period, i.student_id, i.issued_on, i.due_on, t.billed, least(t.billed, greatest(0, i.paid - coalesce(m.amount, 0))) as paid
      from invoices i left join moved m on m.invoice_id = i.id left join later l on l.entity_id = i.id
      cross join lateral (select coalesce((l.before->>'amount')::numeric, i.amount) - coalesce((l.before->>'discount')::numeric, i.discount) + coalesce((l.before->>'fine')::numeric, i.fine) as billed) t
      where i.school_id = ${schoolId} and coalesce(l.before->>'status', i.status) <> 'void' and i.issued_on <= ${f.asOf}::date
        ${f.range.year ? sql`and i.issued_on between ${f.range.year.starts_on}::date and ${f.range.year.ends_on}::date` : sql``}
        ${f.range.none ? sql`and false` : sql``})`;
}

function feeRows(schoolId: number, f: FeeFilter) {
  const day = f.basis === "balance" ? f.asOf : f.range.today;
  const source = f.basis === "balance" ? invoicesAsOf(schoolId, f) : sql`
    inv as (
      select i.id, i.invoice_no, i.period, i.student_id, i.issued_on, i.due_on, i.amount - i.discount + i.fine as billed, i.paid
      from invoices i where i.school_id = ${schoolId} ${f.basis === "due" ? sql`and i.status <> 'void' ${dateIn(sql`i.due_on`, f.range)}` : sql``})`;
  const state = sql`case when i.id is null then null when i.billed - i.paid <= 0 then 'paid' when i.due_on < ${day}::date then 'overdue' when i.paid > 0 then 'partial' else 'unpaid' end`;
  const base = f.basis === "paid"
    ? sql`
      select p.id, p.student_id, p.invoice_id, p.receipt_no, p.method, (p.received_at at time zone ${f.range.timezone})::date as received_on, p.received_at as sort_at, p.amount as received,
        coalesce((select sum(r.amount) from refunds r where r.payment_id = p.id and r.status = 'paid'), 0) as refunded,
        i.invoice_no, i.period, i.issued_on, i.due_on, i.billed, i.paid, ${state} as state, coalesce(i.issued_on, (p.received_at at time zone ${f.range.timezone})::date) as class_on
      from payments p left join inv i on i.id = p.invoice_id
      where p.school_id = ${schoolId} and p.status in ('completed','refunded') ${timeIn(sql`p.received_at`, f.range)}`
    : sql`
      select i.id, i.student_id, i.id as invoice_id, null::text as receipt_no, null::text as method, null::date as received_on, null::timestamptz as sort_at, 0::numeric as received, 0::numeric as refunded,
        i.invoice_no, i.period, i.issued_on, i.due_on, i.billed, i.paid, ${state} as state, i.issued_on as class_on
      from inv i`;
  const status = !f.status ? sql`` : f.status === "paid" ? sql`and x.billed - x.paid <= 0`
    : f.status === "unpaid" ? sql`and x.billed - x.paid > 0 and x.paid <= 0`
      : f.status === "partial" ? sql`and x.billed - x.paid > 0 and x.paid > 0`
        : f.status === "overdue" ? sql`and x.state = 'overdue'` : sql`and x.billed - x.paid > 0`;
  const like = `%${(f.q ?? "").replace(/[\\%_]/g, "\\$&")}%`;
  return sql`
    with ${source}, base as (${base}), found as (
      select x.*, s.full_name as student, s.admission_no, coalesce(c.name || se.name, '—') as class_label, c.grade_level, se.name as section_name
      from base x join students s on s.id = x.student_id
      left join sections se on se.id = ${sectionOn(sql`s.id`, sql`x.class_on`, sql`s.section_id`)}
      left join classes c on c.id = se.class_id
      where true ${status}
        ${f.classId ? sql`and c.id = ${f.classId}` : sql``} ${f.sectionId ? sql`and se.id = ${f.sectionId}` : sql``}
        ${f.q ? sql`and (s.full_name ilike ${like} or s.admission_no ilike ${like} or x.invoice_no ilike ${like} or x.receipt_no ilike ${like})` : sql``})`;
}

/** One page of matching records (or all of them for an export) plus totals over every match. */
export async function getFeeRecords(schoolId: number, f: FeeFilter, opts: { page?: number; pageSize?: number } = {}) {
  const pageSize = opts.pageSize ?? 25;
  const [totals] = await sql<FeeTotals[]>`${feeRows(schoolId, f)}
    select count(*)::int as count, count(distinct student_id)::int as students, coalesce(sum(billed), 0) as billed, coalesce(sum(paid), 0) as paid,
      coalesce(sum(greatest(billed - paid, 0)), 0) as balance, coalesce(sum(greatest(billed - paid, 0)) filter (where state = 'overdue'), 0) as overdue,
      coalesce(sum(received), 0) as received, coalesce(sum(refunded), 0) as refunded from found`;
  const page = Math.min(Math.max(1, opts.page ?? 1), Math.max(1, Math.ceil(totals.count / pageSize)));
  const rows = await sql<FeeRow[]>`${feeRows(schoolId, f)}
    select id, invoice_id, invoice_no, period, student_id, student, admission_no, class_label, issued_on::text, due_on::text, coalesce(billed, 0) as billed, coalesce(paid, 0) as paid,
      greatest(coalesce(billed - paid, 0), 0) as balance, state, receipt_no, method, received_on::text, received, refunded
    from found order by ${f.basis === "paid" ? sql`sort_at desc, id desc` : sql`due_on desc, grade_level nulls last, section_name, student, id`}
    limit ${pageSize} offset ${(page - 1) * pageSize}`;
  return { rows, totals, page, pageSize };
}

/**
 * First day invoice changes were logged for the school. For earlier days receipts still give the right paid amount, but
 * later edits to an invoice's amount, discount or late fee can't be undone.
 */
export async function financeLogStart(schoolId: number, timezone: string) {
  const [r] = await sql<{ day: string | null }[]>`select (min(created_at) at time zone ${timezone})::date::text as day from finance_events where school_id = ${schoolId}`;
  return r?.day ?? null;
}
