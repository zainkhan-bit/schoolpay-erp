import { PageHeader } from "@/components/shell/page-header";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { approveStagedRestore } from "./actions";

export default async function BackupsPage({ searchParams }: PageProps<"/platform/backups">) {
  await requireUser(["super_admin"]);
  const sp = await searchParams;
  const requests = await sql<{ id: number; school: string; status: string; reason: string; staging_schema: string | null; worker_note: string | null; available: boolean }[]>`
    select r.id, s.name as school, r.status, r.reason, r.staging_schema, r.worker_note, coalesce(b.status='verified',false) as available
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
      {r.status === "pending" && r.available && <form action={approveStagedRestore.bind(null, r.id)} className="mt-3 flex flex-wrap gap-3">
        <label className="text-sm"><input type="checkbox" name="confirm" required /> Restore into the isolated staging database</label>
        <SubmitButton>Approve staging restore</SubmitButton>
      </form>}
    </Card>)}</div>
    {!requests.length && <p className="text-sm text-muted">No restore requests.</p>}
  </>;
}
