import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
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
  const schools = await sql<{ id: number; name: string; last: string | null; late: boolean; size: number | null; copy: string | null; key_id: string | null; failed: string | null; drill: string | null }[]>`
    select s.id, s.name, b.verified_at::text as last, coalesce(b.verified_at < now() - interval '26 hours', true) as late, b.size_bytes as size, b.copy_state as copy, b.key_id,
      (select max(requested_at)::text from tenant_backups f where f.school_id = s.id and f.status = 'failed' and f.id > coalesce(b.id, 0)) as failed,
      (select max(completed_at)::text from restore_requests r where r.school_id = s.id and r.status = 'completed') as drill
    from schools s left join lateral (select * from tenant_backups b where b.school_id = s.id and b.status = 'verified' order by b.captured_at desc limit 1) b on true
    where s.status in ('active','trial') order by b.verified_at nulls first, s.name`;
  return <>
    <PageHeader title="Backups and recovery" subtitle="The last verified backup of every school, and restore requests for the separate recovery database." />
    <Card className="mb-6 p-6">
      <CardHeader title="Last backups" subtitle="Verified means: encrypted, read back, rebuilt in the recovery database and every figure compared." />
      <div className="mt-3"><DataTable caption="Last backups" rows={schools} rowKey={(s) => s.id} empty="No schools." columns={[
        { key: "n", header: "School", cell: (s) => <span className="font-bold text-ink">{s.name}</span> },
        { key: "b", header: "Last verified backup", cell: (s) => <><Badge tone={s.late ? "coral" : "mint"}>{s.last ? (s.late ? "Late" : "On time") : "None"}</Badge>{s.last && <span className="mt-1 block text-[11px] text-muted">{dateTime(s.last)}{s.size ? ` · ${Math.max(1, Math.round(s.size / 1024))} KB` : ""}{s.key_id ? ` · key ${s.key_id}` : ""}</span>}{s.failed && <span className="mt-1 block text-[11px] text-coral-ink">Failed {dateTime(s.failed)}</span>}</> },
        { key: "c", header: "Second copy", cell: (s) => (s.copy === "ok" ? "Yes" : s.copy === "failed" ? "Failed" : "Not set up") },
        { key: "d", header: "Last restore drill", cell: (s) => (s.drill ? dateTime(s.drill) : "None yet") },
      ]} /></div>
    </Card>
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
