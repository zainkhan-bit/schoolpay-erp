import "server-only";
import type { TransactionSql } from "postgres";
import { monthDays, termOf, type FeeKind, type SchoolYear } from "./fee-periods";

export type FeeLine = { d: string; a: number; kind: FeeKind; covers: string; fee_id: number | null };
export type StudentFees = { student_id: number; amount: number; discount: number; lines: FeeLine[] };

/** The academic year a month is billed in: the one that began last, when two touch the same month. */
export async function billingYear(tx: TransactionSql, schoolId: number, billing: string) {
  const m = monthDays(billing);
  const [year] = await tx<SchoolYear[]>`select id, starts_on::text, ends_on::text, terms from academic_years
    where school_id = ${schoolId} and starts_on <= ${m.to} and ends_on >= ${m.from} order by starts_on desc limit 1`;
  return year ?? null;
}

/**
 * What every active student still has to be billed for in a month:
 * - monthly heads and the bus once a month, term heads once a term, yearly heads once an academic year;
 * - one-time heads once, for students who joined in the current year and didn't come from an import (their old fees are in the opening balance).
 * Term and yearly heads that were missed are added by the next run in the same term or year. Without an academic year neither can be billed.
 * Concessions reduce the monthly heads. Call it inside the transaction that writes the invoices.
 */
export async function feesDue(tx: TransactionSql, schoolId: number, billing: string, kinds: readonly FeeKind[], only?: { studentId: number; classId: number | null }) {
  const m = monthDays(billing), year = await billingYear(tx, schoolId, billing), term = year && termOf(year, billing);
  const period = new Date(`${m.from}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const usable = kinds.filter((k) => year || (k !== "termly" && k !== "yearly"));
  const key = { monthly: `month:${billing}`, transport: `bus:${billing}`, once: "once", yearly: year ? `year:${year.id}` : "", termly: year && term ? `term:${year.id}:${term.term}` : "" };
  const joinedFrom = year?.starts_on ?? monthDays(`${Number(billing.slice(0, 4)) - 1}${billing.slice(4)}`).from;
  const rows = await tx<StudentFees[]>`
    with st as (
      select s.id, coalesce(se.class_id, ${only?.classId ?? null}::int) as class_id,
        coalesce((select max(c.percent) from concessions c where c.student_id = s.id and c.status = 'approved'), 0) as off,
        s.joined_on between ${joinedFrom}::date and ${m.to}::date and not exists (select 1 from import_rows ir where ir.student_id = s.id) as is_new
      from students s left join sections se on se.id = s.section_id
      where s.school_id = ${schoolId} and s.status = 'active' ${only ? tx`and s.id = ${only.studentId}` : tx``}),
    heads as (
      select st.id as student_id, st.off, f.id as fee_id, f.name as d, f.amount as a, f.frequency as kind, k.covers, k.from_day, k.to_day
      from st join fee_structures f on f.class_id = st.class_id and f.school_id = ${schoolId} and f.amount > 0
      join (values ('monthly', ${key.monthly}, null::date, null::date), ('once', ${key.once}, '-infinity'::date, 'infinity'::date),
        ('yearly', ${key.yearly}, ${year?.starts_on ?? null}::date, ${year?.ends_on ?? null}::date),
        ('termly', ${key.termly}, ${term?.from ?? null}::date, ${term?.to ?? null}::date)) as k(kind, covers, from_day, to_day) on k.kind = f.frequency
      where f.frequency = any(${usable as string[]}) and (f.frequency <> 'once' or st.is_new)
      union all
      select st.id, st.off, null, 'Transport · ' || r.name, r.monthly_fee, 'transport', ${key.transport}, null, null
      from st join transport_assignments ta on ta.student_id = st.id join routes r on r.id = ta.route_id and r.school_id = ${schoolId} and r.monthly_fee > 0
      where ${usable.includes("transport")} and ta.starts_on <= ${m.to}::date),
    due as (
      select h.* from heads h where case
        -- An invoice of this month whose lines don't say what they cover is from before, and was the month's bill.
        when h.kind = 'monthly' then not exists (select 1 from invoices i where i.student_id = h.student_id and i.school_id = ${schoolId} and i.period = ${period} and i.status <> 'void'
          and (exists (select 1 from invoice_lines l where l.invoice_id = i.id and l.covers = h.covers) or not exists (select 1 from invoice_lines l where l.invoice_id = i.id and l.covers is not null)))
        else not exists (select 1 from invoices i join invoice_lines l on l.invoice_id = i.id
          where i.student_id = h.student_id and i.school_id = ${schoolId} and i.status <> 'void' and (l.fee_id = h.fee_id or lower(l.description) = lower(h.d) or (h.kind = 'transport' and l.covers = h.covers))
            and (l.covers = h.covers or (l.covers is null and i.issued_on between h.from_day and h.to_day))) end)
    select student_id, sum(a)::float as amount, round(coalesce(sum(a) filter (where kind = 'monthly'), 0) * max(off) / 100)::float as discount,
      json_agg(json_build_object('d', d, 'a', a, 'kind', kind, 'covers', covers, 'fee_id', fee_id) order by array_position(array['monthly','termly','yearly','once','transport'], kind), d) as lines
    from due group by student_id order by student_id`;
  return { rows, period, year, term: term?.term ?? null };
}

export const invoiceLines = (invoiceId: number, lines: FeeLine[]) => lines.map((l) => ({ invoice_id: invoiceId, description: l.d, amount: l.a, covers: l.covers, fee_id: l.fee_id }));
