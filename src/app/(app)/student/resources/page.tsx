import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import { Tabs } from "@/components/ui/tabs";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago } from "@/lib/format";

export const metadata: Metadata = { title: "Learning resources · School Pay" };
const KINDS: Record<string, string> = { notes: "Notes", worksheet: "Worksheet", slides: "Slides", video: "Video", link: "Web link" };

export default async function ResourcesPage({ searchParams }: PageProps<"/student/resources">) {
  const user = await requireSchoolUser(["student"]);
  const sp = await searchParams;
  const rows = await sql<{ id: number; topic: string; kind: string; body: string; url: string; created_at: string; subject: string; teacher: string | null }[]>`
    select cc.id, cc.topic, cc.kind, cc.body, cc.url, cc.created_at::text, sub.name as subject, e.name as teacher
    from course_content cc join students s on s.section_id = cc.section_id and s.user_id = ${user.id}
    join subjects sub on sub.id = cc.subject_id left join employees e on e.id = cc.teacher_id
    where cc.status = 'published' order by cc.created_at desc`;
  const subjects = [...new Set(rows.map((r) => r.subject))];
  const subject = typeof sp.subject === "string" && subjects.includes(sp.subject) ? sp.subject : "all";
  const list = subject === "all" ? rows : rows.filter((r) => r.subject === subject);
  return (
    <>
      <PageHeader title="Learning resources" subtitle="Notes, worksheets and links your teachers have shared with your class" />
      {subjects.length > 1 && <div className="mb-4"><Tabs current={subject} items={[{ label: "All subjects", value: "all", href: "/student/resources" }, ...subjects.map((s) => ({ label: s, value: s, href: `/student/resources?subject=${encodeURIComponent(s)}` }))]} /></div>}
      {list.length === 0 ? <EmptyState title="No resources yet" body="When your teachers publish notes or links, they’ll appear here." /> : (
        <div className="grid gap-4 lg:grid-cols-2">
          {list.map((r) => (
            <Card key={r.id} className="p-6">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[11px] font-bold text-brand uppercase">{r.subject}</p><h2 className="mt-1 text-[16px] font-bold text-ink">{r.topic}</h2></div><Badge tone="blue">{KINDS[r.kind]}</Badge></div>
              <p className="mt-2 text-[12px] whitespace-pre-line text-ink">{r.body}</p>
              {r.url && <a href={r.url} target="_blank" rel="noreferrer" className="mt-3 inline-block text-[12px] font-bold text-brand">Open {KINDS[r.kind].toLowerCase()} ↗</a>}
              <p className="mt-3 text-[11px] text-muted">{r.teacher ?? "Teacher"} · {ago(r.created_at)}</p>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
