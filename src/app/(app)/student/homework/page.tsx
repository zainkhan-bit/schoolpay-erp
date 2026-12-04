import type { Metadata } from "next";
import Link from "next/link";
import { FamilyPage, SimpleTable } from "@/components/features/family-page";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { submitHomework } from "@/lib/actions/family";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime, dayMonth, todayISO } from "@/lib/format";
import { resolveChild } from "@/lib/queries/family";
import { STUDENT_QUICK } from "@/lib/queries/student-quick";

export const metadata: Metadata = { title: "Homework & assignments · School Pay" };

const ERRORS: Record<string, string> = { empty: "Write your answer or add a link before submitting.", link: "Links must start with https://", graded: "This work has already been marked, so it can’t be changed." };

export default async function StudentHomework({ searchParams }: PageProps<"/student/homework">) {
  const user = await requireSchoolUser(["student"]);
  const sp = await searchParams;
  const { child: me } = await resolveChild(user);
  const today = todayISO();
  const rows = await sql<{ id: number; title: string; instructions: string; subject: string; teacher: string | null; teacher_user: number | null; due_on: string; max_points: number; status: string | null; content: string | null; link: string | null; points: number | null; feedback: string | null; submitted_at: string | null }[]>`
    select h.id, h.title, h.instructions, su.name as subject, e.name as teacher, e.user_id as teacher_user, h.due_on::text, h.max_points,
      hs.status, hs.content, hs.link, hs.points, hs.feedback, hs.submitted_at::text
    from homework h join subjects su on su.id = h.subject_id left join employees e on e.id = h.teacher_id
    left join homework_submissions hs on hs.homework_id = h.id and hs.student_id = ${me.id}
    where h.section_id = ${me.section_id ?? 0} order by (hs.id is null and h.due_on >= ${today}) desc, h.due_on desc limit 30`;
  const open = rows.filter((r) => !r.status && r.due_on >= today);
  const done = rows.filter((r) => r.status);
  const month = today.slice(0, 7);
  const onTime = done.filter((r) => r.status !== "late").length;
  const feedback = rows.filter((r) => r.feedback);
  const sel = rows.find((r) => r.id === Number(sp.open));
  const err = typeof sp.error === "string" ? ERRORS[sp.error] : undefined;

  return (
    <>
      <PageHeader title="Homework & assignments" subtitle="Plan work, submit answers and track teacher feedback." />
      {sp.submitted && <div className="mb-4"><Notice>Submitted. Your teacher has been notified.</Notice></div>}
      <FamilyPage
        stats={[
          { label: "Open tasks", value: open.length, note: `${open.filter((r) => r.due_on === today).length} due today`, tone: open.length ? "amber" : "brand" },
          { label: "Completed", value: done.filter((r) => r.submitted_at?.startsWith(month)).length, note: "This month" },
          { label: "On-time rate", value: done.length ? `${Math.round((100 * onTime) / done.length)}%` : "—", note: `${done.length - onTime} late`, tone: "blue" },
          { label: "Feedback", value: feedback.length, note: "Teacher comments" },
        ]}
        title="Assignment board"
        subtitle="Updated from school records"
        table={<SimpleTable head={["Assignment", "Subject", "Due", "Status", ""]} empty="No homework set for your class yet." rows={rows.map((r) => [
          <span key="t" className="font-bold text-ink">{r.title}</span>, r.subject,
          r.due_on === today ? "Today" : dayMonth(r.due_on + "T12:00:00"),
          r.status ? <StatusBadge key="s" status={r.status} label={r.points != null ? `Marked · ${r.points}/${r.max_points}` : undefined} /> : r.due_on < today ? <Badge key="s" tone="coral">Missing</Badge> : <Badge key="s" tone="gray">Not started</Badge>,
          <ButtonLink key="o" size="sm" variant={sel?.id === r.id ? "primary" : "secondary"} href={`/student/homework?open=${r.id}#work`}>{r.status ? "View" : "Open"}</ButtonLink>,
        ])} />}
        updatesTitle="Submission checklist"
        updates={["Read the instructions and the marking points", "Write your answer, or paste a link to your file (Google Drive, OneDrive)", "Check your name and class are on any uploaded file"]}
        quick={STUDENT_QUICK}
      >
        {sel && (
          <Card className="p-6" id="work">
            <CardHeader title={sel.title} subtitle={`${sel.subject} · ${sel.teacher ?? "Teacher"} · due ${dayMonth(sel.due_on + "T12:00:00")} · ${sel.max_points} points`} action={<Link href="/student/homework" className="text-[12px] font-bold text-muted">Close</Link>} />
            <p className="mt-4 whitespace-pre-line text-[13px] text-ink">{sel.instructions || "No extra instructions."}</p>
            {sel.feedback && <div className="mt-4"><Notice tone="blue"><b>Feedback{sel.points != null ? ` · ${sel.points}/${sel.max_points}` : ""}:</b> {sel.feedback}</Notice></div>}
            {err && <div className="mt-4"><Notice tone="coral">{err}</Notice></div>}
            {sel.status && ["graded", "returned"].includes(sel.status) ? (
              <div className="mt-4 rounded-12 bg-canvas p-4 text-[13px]"><p className="text-ink whitespace-pre-line">{sel.content}</p>{sel.link && <a className="mt-2 block font-bold text-brand" href={sel.link} target="_blank" rel="noreferrer">{sel.link}</a>}</div>
            ) : (
              <form action={submitHomework.bind(null, sel.id)} className="mt-4 grid gap-4">
                {sel.submitted_at && <p className="text-[12px] text-muted">Last submitted {dateTime(sel.submitted_at)}. You can update it until it is marked.</p>}
                {!sel.status && sel.due_on < today && <Notice tone="amber">This is past the due date and will be marked late.</Notice>}
                <FormField label="Your answer" name="content"><Textarea id="content" name="content" rows={6} maxLength={5000} defaultValue={sel.content ?? ""} /></FormField>
                <FormField label="Link to file (optional)" name="link" hint="https:// link to a shared document or photo"><Input id="link" name="link" type="url" defaultValue={sel.link ?? ""} placeholder="https://" /></FormField>
                <div className="flex justify-end gap-2">{sel.teacher_user && <ButtonLink variant="secondary" href={`/inbox?with=${sel.teacher_user}`}>Ask teacher</ButtonLink>}<SubmitButton pendingText="Submitting…">{sel.status ? "Update submission" : "Submit work"}</SubmitButton></div>
              </form>
            )}
          </Card>
        )}
      </FamilyPage>
    </>
  );
}
