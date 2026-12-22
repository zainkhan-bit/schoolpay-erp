import { PageHeader } from "@/components/shell/page-header";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime } from "@/lib/format";
import { approveStagedRestore } from "./actions";

export default async function BackupsPage({ searchParams }: PageProps<"/platform/backups">) {
  await requireUser(["super_admin"]);
  const sp = await searchParams;
  const requests = await sql<{ id: number; school: string; status: string; reason: string; staging_schema: string | null; worker_note: string | null; available: boolean; taken: Record<string, string> | null; found: Record<string, string> | null; captured_at: string | null }[]>`
    select r.id, s.name as school, r.status, r.reason, r.staging_schema, r.worker_note, coalesce(b.status='verified',false) as available, b.totals as taken, r.totals as found, b.captured_at::text
    from restore_requests r join schools s on s.id=r.school_id left join tenant_backups b on b.id=r.backup_id and b.school_id=r.school_id
    order by r.created_at desc limit 100`;
  return <>
    <PageHeader title="Staged recovery" subtitle="Review restore requests for the separate recovery database." />
    {sp.error && <Notice tone="coral">Confirm staging recovery and choose a pending request with a verified backup.</Notice>}
    {sp.approved && <Notice>Approved for isolated staging restore.</Notice>}
    <div className="mt-4 grid gap-3">{requests.map((r) => <Card key={r.id} className="p-4">
      <h2 className="font-bold">{r.school} · Request {r.id}</h2>
      <p className="text-sm">{r.status} · {r.reason}</p>
      {r.worker_note && <p className="text-sm">{r.worker_note} {r.staging_schema && <code>{r.staging_schema}</code>}</p>}
      {r.taken && r.found && <details className="mt-2 text-sm">
        <summary className="cursor-pointer font-bold text-brand">Compare the restored copy with the backup{r.captured_at ? ` of ${dateTime(r.captured_at)}` : ""}</summary>
        <div className="mt-2 overflow-x-auto"><table className="w-full text-left text-[12px]"><thead><tr><th scope="col" className="py-1 pr-4">Figure</th><th scope="col" className="py-1 pr-4">Backup</th><th scope="col" className="py-1 pr-4">Restored copy</th><th scope="col" className="py-1">Result</th></tr></thead>
          <tbody>{Object.entries(r.taken).map(([k, v]) => <tr key={k} className="border-t border-line"><td className="py-1 pr-4">{k}</td><td className="py-1 pr-4 break-all">{v}</td><td className="py-1 pr-4 break-all">{r.found![k] ?? "missing"}</td><td className="py-1 font-bold">{r.found![k] === v ? "Same" : "Different"}</td></tr>)}</tbody></table></div>
      </details>}
      {r.status === "pending" && r.available && <form action={approveStagedRestore.bind(null, r.id)} className="mt-3 flex flex-wrap gap-3">
        <label className="text-sm"><input type="checkbox" name="confirm" required /> Restore into the isolated staging database</label>
        <SubmitButton>Approve staging restore</SubmitButton>
      </form>}
    </Card>)}</div>
    {!requests.length && <p className="text-sm text-muted">No restore requests.</p>}
  </>;
}
