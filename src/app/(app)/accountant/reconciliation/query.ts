import "server-only";
import { sql } from "@/lib/db";

export type ReconFilters = { range: "today" | "week" | "month"; provider: string; state: "pending" | "matched" | "all"; q: string };

export function parseRecon(sp: Record<string, string | string[] | undefined>): ReconFilters {
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  return {
    range: (["today", "week", "month"] as const).find((r) => r === s("range")) ?? "week",
    provider: s("provider") || "all",
    state: (["pending", "matched", "all"] as const).find((r) => r === s("state")) ?? "pending",
    q: s("q").trim().slice(0, 40),
  };
}

export async function listOnline(schoolId: number, f: ReconFilters) {
  const since = f.range === "today" ? sql`date_trunc('day', now() at time zone 'Asia/Karachi') at time zone 'Asia/Karachi'` : f.range === "week" ? sql`now() - interval '7 days'` : sql`date_trunc('month', now())`;
  return sql<{ id: number; receipt_no: string; reference: string; gateway: string | null; amount: number; received_at: string; reconciled: boolean; invoice_no: string | null; full_name: string; status: string }[]>`
    select p.id, p.receipt_no, p.reference, p.gateway, p.amount::float, p.received_at::text, p.reconciled, i.invoice_no, s.full_name, p.status
    from payments p join students s on s.id = p.student_id left join invoices i on i.id = p.invoice_id
    where p.school_id = ${schoolId} and p.method in ('online','card','bank') and p.received_at >= ${since}
      ${f.provider !== "all" ? sql`and p.gateway = ${f.provider}` : sql``}
      ${f.state === "pending" ? sql`and not p.reconciled and p.status = 'completed'` : f.state === "matched" ? sql`and p.reconciled` : sql``}
      ${f.q ? sql`and (p.reference ilike ${"%" + f.q + "%"} or p.receipt_no ilike ${"%" + f.q + "%"})` : sql``}
    order by p.received_at desc limit 200`;
}
