import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { DataTable } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { deleteContent, saveContent, setContentStatus } from "@/lib/actions/content";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago } from "@/lib/format";
import { ConfirmButton } from "@/components/ui/confirm-button";

export const metadata: Metadata = { title: "Course content · School Pay" };
const KINDS: Record<string, string> = { notes: "Notes", worksheet: "Worksheet", slides: "Slides", video: "Video link", link: "Web link" };
const ERR: Record<string, string> = { course: "Choose one of your classes.", topic: "Enter a topic (3–120 characters).", kind: "Choose the resource type.", body: "Add the learning material (at least 10 characters).", url: "Add an https link for videos and web links.", missing: "That resource was not found." };

export default async function ContentPage({ searchParams }: PageProps<"/teacher/content">) {
  const user = await requireSchoolUser(["teacher"]);
  const sp = await searchParams;
  const courses = await sql<{ section_id: number; subject_id: number; label: string }[]>`
    select ss.section_id, ss.subject_id, c.name || se.name || ' · ' || sub.name as label from section_subjects ss
    join employees e on e.id = ss.teacher_id join sections se on se.id = ss.section_id join classes c on c.id = se.class_id join subjects sub on sub.id = ss.subject_id
    where e.user_id = ${user.id} order by c.grade_level, se.name, sub.name`;
  const filter = sp.status === "draft" || sp.status === "published" ? sp.status : "all";
  const rows = await sql<{ id: number; topic: string; kind: string; body: string; url: string; status: string; created_at: string; course: string; students: number }[]>`
    select cc.id, cc.topic, cc.kind, cc.body, cc.url, cc.status, cc.created_at::text, c.name || se.name || ' · ' || sub.name as course,
      (select count(*) from students s where s.section_id = cc.section_id and s.status = 'active')::int as students
    from course_content cc join employees e on e.id = cc.teacher_id join sections se on se.id = cc.section_id join classes c on c.id = se.class_id join subjects sub on sub.id = cc.subject_id
    where e.user_id = ${user.id} ${filter === "all" ? sql`` : sql`and cc.status = ${filter}`} order by cc.created_at desc`;
  const preview = rows.find((r) => r.id === Number(sp.preview));
  return (
    <>
      <PageHeader title="Course content" subtitle="Organize learning resources for your classes. Published resources appear in the student portal." />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Please check the form."}</Notice></div>}
      {sp.published && <div className="mb-4"><Notice>Resource published. Students in that class were notified.</Notice></div>}
      {sp.draft && <div className="mb-4"><Notice>Saved as draft. Only you can see it.</Notice></div>}
      {sp.deleted && <div className="mb-4"><Notice>Resource deleted.</Notice></div>}
      <form action={saveContent} id="new" className="mb-6">
        <BuilderLayout
          summary={[["Your classes", courses.length], ["Published", rows.filter((r) => r.status === "published").length], ["Drafts", rows.filter((r) => r.status === "draft").length]]}
          steps={[{ label: "Choose course", done: false }, { label: "Topic and type", done: false }, { label: "Preview", done: false }, { label: "Publish", done: false }]}
          actions={<><Button type="submit" name="intent" value="publish">Publish resource</Button><Button type="submit" name="intent" value="draft" variant="secondary">Save draft</Button></>}
        >
          <Card className="p-6">
            <CardHeader title="New resource" subtitle="Notes, worksheets, slides or links students can open at home" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Course" name="course"><Select id="course" name="course" required defaultValue=""><option value="" disabled>Select course</option>{courses.map((c) => <option key={`${c.section_id}:${c.subject_id}`} value={`${c.section_id}:${c.subject_id}`}>{c.label}</option>)}</Select></FormField>
              <FormField label="Resource type" name="kind"><Select id="kind" name="kind" defaultValue="notes">{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
              <FormField label="Topic" name="topic" className="sm:col-span-2"><Input id="topic" name="topic" required placeholder="Enter topic" /></FormField>
              <FormField label="Content" name="body" className="sm:col-span-2"><Textarea id="body" name="body" rows={6} required placeholder="Add learning material" /></FormField>
              <FormField label="Link" name="url" hint="(required for videos and web links)" className="sm:col-span-2"><Input id="url" name="url" type="url" placeholder="https://" /></FormField>
            </div>
          </Card>
        </BuilderLayout>
      </form>
      {preview && (
        <Card className="mb-6 p-6">
          <CardHeader title={`Preview · ${preview.topic}`} subtitle={`${preview.course} · ${KINDS[preview.kind]}`} />
          <p className="mt-3 text-[13px] whitespace-pre-line text-ink">{preview.body}</p>
          {preview.url && <a href={preview.url} target="_blank" rel="noreferrer" className="mt-3 inline-block text-[12px] font-bold text-brand">{preview.url}</a>}
        </Card>
      )}
      <Card className="p-6">
        <CardHeader title="My resources" action={<Tabs current={filter} items={[{ label: "All", value: "all", href: "/teacher/content" }, { label: "Published", value: "published", href: "/teacher/content?status=published" }, { label: "Drafts", value: "draft", href: "/teacher/content?status=draft" }]} />} />
        <div className="mt-4"><DataTable rows={rows} rowKey={(r) => r.id} empty="No resources yet." columns={[
          { key: "t", header: "Topic", cell: (r) => <span><span className="font-bold">{r.topic}</span><br /><span className="text-[11px] text-muted">{r.course} · {ago(r.created_at)}</span></span> },
          { key: "k", header: "Type", cell: (r) => <Badge tone="blue">{KINDS[r.kind]}</Badge> },
          { key: "s", header: "Students", align: "right", cell: (r) => r.students },
          { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
          { key: "x", header: "", align: "right", cell: (r) => (
            <div className="flex justify-end gap-2">
              <a href={`/teacher/content?preview=${r.id}`} className="inline-flex h-8 items-center rounded-12 border border-line px-3 text-[11px] font-bold text-ink hover:bg-canvas">Preview</a>
              <form action={setContentStatus.bind(null, r.id, r.status === "published" ? "draft" : "published")}><Button size="sm" variant="secondary">{r.status === "published" ? "Unpublish" : "Publish"}</Button></form>
              <form action={deleteContent.bind(null, r.id)}><ConfirmButton title="Delete this content?" body="Students will lose access to it.">Delete</ConfirmButton></form>
            </div>
          ) },
        ]} /></div>
      </Card>
    </>
  );
}
