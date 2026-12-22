"use server";

import { requireSchoolUser } from "@/lib/auth";
import { parseBankStatement } from "@/lib/bank-statement";
import { sql } from "@/lib/db";

type Match = { reference: string; amount: string; outcome: string };
export type StatementState = { error?: string; source?: string; rows?: Match[]; posted?: number };

export async function reviewStatement(_previous: StatementState, form: FormData): Promise<StatementState> {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const file = form.get("statement");
  const confirm = form.get("confirm") === "yes";
  if (!confirm && (!(file instanceof File) || file.size > 128_000)) return { error: "file" };
  const source = confirm ? String(form.get("source") ?? "") : await (file as File).text();
  let lines;
  try {
    lines = parseBankStatement(source);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "invalid" };
  }
  return sql.begin(async tx => {
    // Serialize imports for this school. The update also rechecks each payment after waiting on other writers.
    await tx`select pg_advisory_xact_lock(2626, ${user.schoolId})`;
    // A line may quote the provider's reference, or the payment reference this app gave the order. The amount is what the
    // family paid: the receipt, or the whole confirmed attempt when part of it was more than the invoice needed.
    const matched = await tx<(Match & { line: number; payment_id: number | null; intent_id: string | null })[]>`
      select s.line, s.reference, s.amount, min(p.id) as payment_id, min(a.id) as intent_id,
        case when count(p.id) = 0 then 'unmatched' when count(p.id) > 1 then 'ambiguous'
             when bool_or(p.reconciled and (a.settled_on is not null or a.id is null or s.settled_on is null)) then 'matched' else 'ready' end as outcome
      from jsonb_array_elements(${tx.json(lines)}::jsonb) with ordinality as entry(item, line_no)
      cross join lateral (select line_no::int as line, item->>'reference' as reference, item->>'amount' as amount, item->>'settledOn' as settled_on) s
      left join (payments p left join payment_intents a on a.payment_id = p.id and a.school_id = p.school_id and a.mode <> 'demo') on p.school_id = ${user.schoolId}
        and (p.reference = s.reference or a.reference = s.reference) and (p.amount = s.amount::numeric or a.confirmed_amount = s.amount::numeric)
        and (p.online_key is null or p.online_key not like '%:extra:%') and p.status = 'completed' and p.method in ('online', 'bank')
      group by s.line, s.reference, s.amount, s.settled_on order by s.line`;
    if (!confirm) {
      const quote = (value = "") => `"${value.replaceAll('"', '""')}"`;
      const approvedRows = matched.filter(row => row.outcome === "ready").map(row => lines[row.line - 1])
        .map(line => [quote(line.reference), line.amount, line.fee ?? "", line.settledOn ?? ""].join(","));
      return {
        source: ["reference,amount,fee,settled_on", ...approvedRows].join("\n"),
        rows: matched.map(({ reference, amount, outcome }) => ({ reference, amount, outcome })),
      };
    }
    const ready = matched.filter(row => row.outcome === "ready" && row.payment_id !== null);
    if (!ready.length) return { posted: 0 };
    const updated = await tx`update payments set reconciled = true where school_id = ${user.schoolId}
      and id in ${tx(ready.map(row => row.payment_id!))} and status = 'completed' returning id`;
    // Settlement facts belong to the attempt; the receipt and the family's balance don't change.
    for (const row of ready) {
      const { fee, settledOn } = lines[row.line - 1];
      if (row.intent_id && (fee || settledOn)) await tx`update payment_intents set gateway_fee = coalesce(${fee ?? null}::numeric, gateway_fee), net_amount = coalesce(${row.amount}::numeric - ${fee ?? null}::numeric, net_amount),
        settled_on = coalesce(${settledOn ?? null}::date, settled_on), next_check_at = case when ${Boolean(settledOn)} then null else next_check_at end where id = ${row.intent_id} and school_id = ${user.schoolId}`;
    }
    if (updated.length) await tx`
      insert into audit_log (school_id, user_id, action, entity, details)
      values (${user.schoolId}, ${user.id}, 'payments.statement_imported', 'payment', jsonb_build_object('count', ${updated.length}::int))`;
    return { posted: updated.length };
  });
}
