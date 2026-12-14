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
    const matched = await tx<(Match & { payment_id: number | null })[]>`
      select s.reference, s.amount, min(p.id) as payment_id,
        case when count(p.id) = 0 then 'unmatched' when count(p.id) > 1 then 'ambiguous'
             when bool_or(p.reconciled) then 'matched' else 'ready' end as outcome
      from jsonb_array_elements(${tx.json(lines)}::jsonb) with ordinality as entry(item, line_no)
      cross join lateral (select item->>'reference' as reference, item->>'amount' as amount) s
      left join payments p on p.school_id = ${user.schoolId} and p.reference = s.reference
        and p.amount = s.amount::numeric and p.status = 'completed' and p.method in ('online', 'bank')
      group by entry.line_no, s.reference, s.amount order by entry.line_no`;
    if (!confirm) {
      const approvedRows = matched.filter(row => row.outcome === "ready")
        .map(row => `"${row.reference.replaceAll('"', '""')}",${row.amount}`);
      return {
        source: ["reference,amount", ...approvedRows].join("\n"),
        rows: matched.map(({ reference, amount, outcome }) => ({ reference, amount, outcome })),
      };
    }
    const ids = matched.filter(row => row.outcome === "ready" && row.payment_id !== null).map(row => row.payment_id!);
    if (!ids.length) return { posted: 0 };
    const updated = await tx`update payments set reconciled = true where school_id = ${user.schoolId}
      and id in ${tx(ids)} and status = 'completed' and not reconciled returning id`;
    if (updated.length) await tx`
      insert into audit_log (school_id, user_id, action, entity, details)
      values (${user.schoolId}, ${user.id}, 'payments.statement_imported', 'payment', jsonb_build_object('count', ${updated.length}::int))`;
    return { posted: updated.length };
  });
}
