import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Notice, Select } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { TICKET_CATEGORIES } from "@/lib/support-categories";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago } from "@/lib/format";
import { FilterForm } from "@/components/ui/filter-form";

export const metadata: Metadata = { title: "Support · School Pay" };
type Row = { id: number; subject: string; category: keyof typeof TICKET_CATEGORIES; priority: string; status: string; created_at: string; updated_at: string; school: string; author: string | null; replies: number };

export default async function SupportPage({ searchParams }: PageProps<"/support">) {
  const user = await requireUser();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const status = sp.status === "open" || sp.status === "closed" ? sp.status : "all";
  const all = user.role === "super_admin";
  const schoolWide = user.role === "school_admin";
  const rows = await sql<Row[]>`
    select t.id, t.subject, t.category, t.priority, t.status, t.created_at::text, t.updated_at::text, s.name as school, u.name as author,
      (select count(*) from support_replies r where r.ticket_id = t.id)::int as replies
    from support_tickets t join schools s on s.id = t.school_id left join users u on u.id = t.user_id
    where ${all ? sql`true` : schoolWide ? sql`t.school_id = ${user.schoolId ?? 0}` : sql`t.user_id = ${user.id}`}
      ${status === "open" ? sql`and t.status in ('open','pending')` : status === "closed" ? sql`and t.status in ('resolved','closed')` : sql``}
      ${q ? sql`and (t.subject ilike ${"%" + q + "%"} or ('SUP-' || lpad(t.id::text, 4, '0')) ilike ${"%" + q + "%"})` : sql``}
    order by (t.status in ('open','pending')) desc, t.updated_at desc limit 100`;
  return (
    <>
      <PageHeader title={all ? "Support tickets" : "Support ticket history"} subtitle={all ? "Requests from every school" : "Review your existing requests and their response status"} actions={user.schoolId ? <ButtonLink href="/support/new" size="sm">Create ticket</ButtonLink> : undefined} />
      {sp.error && <div className="mb-4"><Notice tone="coral">That ticket was not found.</Notice></div>}
      <Card className="p-6">
        <CardHeader title={`${rows.length} ticket${rows.length === 1 ? "" : "s"}`} subtitle="Avoid sharing passwords or sensitive student information in tickets" />
        <FilterForm className="mt-4 flex flex-wrap items-end gap-3" action="/support">
          <label className="min-w-[220px] flex-1"><span className="mb-1 block text-[10px] font-bold text-muted uppercase">Search</span><Input name="q" defaultValue={q} placeholder="Search tickets or SUP-0001" /></label>
          <label><span className="mb-1 block text-[10px] font-bold text-muted uppercase">Filter</span><Select name="status" defaultValue={status}><option value="all">All tickets</option><option value="open">Open</option><option value="closed">Closed</option></Select></label>
          <Button variant="secondary" type="submit">Apply</Button>
        </FilterForm>
        <div className="mt-4"><DataTable rows={rows} rowKey={(r) => r.id} empty={user.schoolId ? <>No tickets yet. <Link href="/support/new" className="font-bold text-brand">Create one</Link>.</> : "No tickets."} columns={[
          { key: "r", header: "Ticket", cell: (r) => <Link href={`/support/${r.id}`} className="font-bold text-brand hover:underline">SUP-{String(r.id).padStart(4, "0")}</Link> },
          { key: "s", header: "Subject", cell: (r) => <span><span className="font-bold">{r.subject}</span><br /><span className="text-[11px] text-muted">{TICKET_CATEGORIES[r.category] ?? r.category}{all || schoolWide ? ` · ${all ? r.school + " · " : ""}${r.author ?? ""}` : ""}</span></span> },
          { key: "p", header: "Priority", cell: (r) => <Badge tone={r.priority === "high" ? "coral" : r.priority === "low" ? "gray" : "blue"}>{r.priority}</Badge> },
          { key: "u", header: "Updated", cell: (r) => ago(r.updated_at) },
          { key: "n", header: "Replies", align: "right", cell: (r) => r.replies },
          { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status === "pending" ? "in_progress" : r.status === "closed" ? "inactive" : r.status} label={r.status === "pending" ? "Awaiting you" : r.status} /> },
        ]} /></div>
      </Card>
    </>
  );
}
