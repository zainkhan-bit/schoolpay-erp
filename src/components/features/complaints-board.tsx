import { Badge, StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Notice, Select, Textarea } from "@/components/ui/form";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { DataTable } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit";
import { Tabs } from "@/components/ui/tabs";
import { updateComplaint } from "@/lib/actions/support";
import { sql } from "@/lib/db";
import { ago, dateTime } from "@/lib/format";

type Row = { id: number; kind: string; category: string; subject: string; body: string; status: string; resolution: string; created_at: string; resolved_at: string | null; by: string | null; assignee: string | null };

/** Teacher, student and parent complaints for school admins and coordinators (Legacy parity 14). */
export async function ComplaintsBoard({ schoolId, base, sp, kinds }: { schoolId: number; base: string; sp: Record<string, string | string[] | undefined>; kinds?: string[] }) {
  const kind = ["teacher", "student", "parent"].includes(String(sp.kind)) ? String(sp.kind) : "all";
  const status = ["open", "in_review", "resolved"].includes(String(sp.status)) ? String(sp.status) : "active";
  const allowed = kinds ?? ["teacher", "student", "parent"];
  const rows = await sql<Row[]>`
    select c.id, c.kind, c.category, c.subject, c.body, c.status, c.resolution, c.created_at::text, c.resolved_at::text, u.name as by, a.name as assignee
    from complaints c left join users u on u.id = c.raised_by left join users a on a.id = c.assigned_to
    where c.school_id = ${schoolId} and c.kind in ${sql(allowed)}
      ${kind === "all" ? sql`` : sql`and c.kind = ${kind}`}
      ${status === "active" ? sql`and c.status <> 'resolved'` : sql`and c.status = ${status}`}
    order by c.created_at desc`;
  const [k] = await sql<{ teacher: number; student: number; parent: number; open: number }[]>`
    select count(*) filter (where kind = 'teacher' and status <> 'resolved')::int as teacher, count(*) filter (where kind = 'student' and status <> 'resolved')::int as student,
      count(*) filter (where kind = 'parent' and status <> 'resolved')::int as parent, count(*) filter (where status = 'open')::int as open
    from complaints where school_id = ${schoolId} and kind in ${sql(allowed)}`;
  const sel = rows.find((r) => r.id === Number(sp.open));
  const q = (o: Record<string, string>) => `${base}?${new URLSearchParams({ kind, status, ...o })}`;
  return (
    <>
      {sp.saved && <div className="mb-4"><Notice>Complaint updated and the person who raised it was notified.</Notice></div>}
      {sp.error === "resolution" && <div className="mb-4"><Notice tone="coral">Write how the complaint was resolved before closing it.</Notice></div>}
      <StatGrid>
        <StatCard label="Teacher complaints" value={k.teacher} note="Not yet resolved" />
        <StatCard label="Student complaints" value={k.student} tone="blue" note="Not yet resolved" />
        <StatCard label="Parent complaints" value={k.parent} tone="amber" note="Not yet resolved" />
        <StatCard label="Waiting for review" value={k.open} tone={k.open ? "coral" : "brand"} />
      </StatGrid>
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="p-6">
          <CardHeader title="Complaints" subtitle="Only complaints within your school and role are shown" />
          <div className="mt-4 flex flex-wrap gap-3">
            <Tabs current={kind} items={[{ label: "All complaints", value: "all", href: q({ kind: "all" }) }, ...allowed.map((x) => ({ label: x[0].toUpperCase() + x.slice(1), value: x, href: q({ kind: x }) }))]} />
            <Tabs current={status} items={[{ label: "Not resolved", value: "active", href: q({ status: "active" }) }, { label: "Open", value: "open", href: q({ status: "open" }) }, { label: "In review", value: "in_review", href: q({ status: "in_review" }) }, { label: "Resolved", value: "resolved", href: q({ status: "resolved" }) }]} />
          </div>
          <div className="mt-4"><DataTable rows={rows} rowKey={(r) => r.id} empty="No complaints match these filters." columns={[
            { key: "r", header: "Ref", cell: (r) => <span className="font-bold">CMP-{String(r.id).padStart(3, "0")}</span> },
            { key: "s", header: "Complaint", cell: (r) => <span><span className="font-bold">{r.subject}</span><br /><span className="text-[11px] text-muted">{r.category} · {r.by ?? "—"} · {ago(r.created_at)}</span></span> },
            { key: "k", header: "From", cell: (r) => <Badge tone={r.kind === "teacher" ? "mint" : r.kind === "student" ? "blue" : "amber"}>{r.kind}</Badge> },
            { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
            { key: "a", header: "", align: "right", cell: (r) => <ButtonLink href={q({ open: String(r.id) }) + "#review"} size="sm" variant="secondary">Review</ButtonLink> },
          ]} /></div>
        </Card>
        <Card className="h-fit p-6" id="review">
          {sel ? (
            <>
              <CardHeader title={`CMP-${String(sel.id).padStart(3, "0")}`} subtitle={`${sel.kind} · ${sel.category} · ${dateTime(sel.created_at)}`} />
              <p className="mt-3 text-[14px] font-bold text-ink">{sel.subject}</p>
              <p className="mt-2 text-[12px] whitespace-pre-line text-ink">{sel.body}</p>
              <p className="mt-2 text-[11px] text-muted">Raised by {sel.by ?? "—"}{sel.assignee ? ` · handled by ${sel.assignee}` : ""}</p>
              <form action={updateComplaint.bind(null, sel.id)} className="mt-4 space-y-3">
                <FormField label="Status" name="status"><Select id="status" name="status" defaultValue={sel.status}><option value="open">Open</option><option value="in_review">In review</option><option value="resolved">Resolved</option></Select></FormField>
                <FormField label="Resolution" name="resolution"><Textarea id="resolution" name="resolution" rows={3} defaultValue={sel.resolution} placeholder="What was done" /></FormField>
                <SubmitButton>Update complaint</SubmitButton>
              </form>
            </>
          ) : <p className="text-[12px] text-muted">Choose Review on a complaint to read it and update its status.</p>}
        </Card>
      </div>
    </>
  );
}
