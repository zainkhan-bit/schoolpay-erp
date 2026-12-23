import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { deleteAnnouncement, saveAnnouncement } from "@/lib/actions/school";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime, num } from "@/lib/format";
import { publishDueNotices } from "@/lib/notices";
import { ConfirmButton } from "@/components/ui/confirm-button";

export const metadata: Metadata = { title: "Announcements · School Pay" };
const AUD: Record<string, string> = { all: "Everyone", parents: "Parents", students: "Students", staff: "All staff", teachers: "Teachers only" };
const ERR: Record<string, string> = { title: "Enter a title (5–120 characters).", audience: "Choose who should see it.", body: "Write the announcement (at least 10 characters).", publish_on: "Choose a valid publish date.", missing: "That announcement was not found." };

type Row = { id: number; title: string; body: string; audience: string; pinned: boolean; status: string; published_at: string; author: string | null; reached: number };

export default async function AnnouncementsPage({ searchParams }: PageProps<"/admin/announcements">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  await publishDueNotices(user.schoolId);
  const rows = await sql<Row[]>`
    select n.id, n.title, n.body, n.audience, n.pinned, n.status, n.published_at::text, u.name as author,
      (select count(*) from notifications x join users xu on xu.id = x.user_id where xu.school_id = n.school_id and x.title = 'Notice: ' || n.title)::int as reached
    from notices n left join users u on u.id = n.author_id where n.school_id = ${user.schoolId} order by n.published_at desc`;
  const editing = rows.find((r) => r.id === Number(sp.edit));
  const delivered = typeof sp.delivered === "string" ? Number(sp.delivered) : 0;
  return (
    <>
      <PageHeader title="Announcements" subtitle="Publish official school notices to parents, students and staff" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}</Notice></div>}
      {sp.published && <div className="mb-4"><Notice>Announcement published and delivered to {num(delivered)} people.</Notice></div>}
      {sp.scheduled && <div className="mb-4"><Notice tone="blue">Announcement scheduled. It appears on the publish date.</Notice></div>}
      {sp.draft && <div className="mb-4"><Notice>Draft saved.</Notice></div>}
      {sp.deleted && <div className="mb-4"><Notice>Announcement deleted.</Notice></div>}
      <form action={saveAnnouncement} className="mb-6">
        {editing && <input type="hidden" name="id" value={editing.id} />}
        <BuilderLayout
          summary={[["Published", rows.filter((r) => r.status === "published").length], ["Scheduled", rows.filter((r) => r.status === "scheduled").length], ["Drafts", rows.filter((r) => r.status === "draft").length]]}
          steps={[{ label: "Write notice", done: Boolean(editing) }, { label: "Choose audience", done: Boolean(editing) }, { label: "Preview", done: false }, { label: "Delivery status", done: editing?.status === "published" }]}
          actions={<><Button type="submit" name="intent" value="publish">Publish announcement</Button><Button type="submit" name="intent" value="draft" variant="secondary">Save draft</Button>{editing && <ButtonLink href="/admin/announcements" variant="ghost">Cancel edit</ButtonLink>}</>}
        >
          <Card className="p-6">
            <CardHeader title={editing ? "Edit announcement" : "New announcement"} subtitle="Published notices also go to each person’s notification centre" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Title" name="title" className="sm:col-span-2"><Input id="title" name="title" required defaultValue={editing?.title} placeholder="Enter notice title" /></FormField>
              <FormField label="Audience" name="audience"><Select id="audience" name="audience" defaultValue={editing?.audience ?? "all"}>{Object.entries(AUD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
              <FormField label="Publish date" name="publish_on" hint="(leave empty to publish now)"><Input id="publish_on" name="publish_on" type="date" /></FormField>
              <FormField label="Message" name="body" className="sm:col-span-2"><Textarea id="body" name="body" rows={6} required defaultValue={editing?.body} placeholder="Enter announcement" /></FormField>
              <label className="flex items-center gap-2 text-[12px] font-bold text-ink"><input type="checkbox" name="pinned" defaultChecked={editing?.pinned} /> Pin to the top of portals</label>
            </div>
          </Card>
        </BuilderLayout>
      </form>
      <Card className="p-6">
        <CardHeader title="All announcements" subtitle="Delivery shows how many people received the notification" />
        <div className="mt-4"><DataTable rows={rows} rowKey={(r) => r.id} empty="No announcements yet." columns={[
          { key: "t", header: "Title", cell: (r) => <span><span className="font-bold">{r.title}</span> {r.pinned && <Badge tone="blue">Pinned</Badge>}<br /><span className="text-[11px] text-muted">{r.body.slice(0, 90)}{r.body.length > 90 ? "…" : ""}</span></span> },
          { key: "a", header: "Audience", cell: (r) => AUD[r.audience] },
          { key: "d", header: "Date", cell: (r) => dateTime(r.published_at) },
          { key: "r", header: "Delivered", align: "right", cell: (r) => (r.status === "published" ? num(r.reached) : "—") },
          { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
          { key: "x", header: "", align: "right", cell: (r) => <div className="flex justify-end gap-2"><ButtonLink href={`/admin/announcements?edit=${r.id}`} size="sm" variant="secondary">Edit</ButtonLink><form action={deleteAnnouncement.bind(null, r.id)}><ConfirmButton title="Delete this announcement?" body="Families and staff will no longer see it.">Delete</ConfirmButton></form></div> },
        ]} /></div>
      </Card>
    </>
  );
}
