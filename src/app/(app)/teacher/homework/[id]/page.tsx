import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime, longDate } from "@/lib/format";
import { getTeacher, myHomework } from "@/lib/queries/teacher";
import { gradeSubmissions } from "../../actions";

export const metadata: Metadata = { title: "Homework submissions · School Pay" };

export default async function HomeworkDetail({ params, searchParams }: PageProps<"/teacher/homework/[id]">) {
  const user = await requireSchoolUser(["teacher"]);
  const id = Number((await params).id);
  const sp = await searchParams;
  const t = await getTeacher(user.id);
  const [h] = await myHomework(t.employeeId, { id });
  if (!h) notFound();
  const [{ instructions }] = await sql<{ instructions: string }[]>`select instructions from homework where id = ${id}`;
  const rows = await sql<{ student_id: number; full_name: string; roll_no: number | null; sub_id: number | null; content: string | null; status: string | null; points: number | null; feedback: string | null; submitted_at: string | null }[]>`
    select s.id as student_id, s.full_name, s.roll_no, x.id as sub_id, x.content, x.status, x.points, x.feedback, x.submitted_at::text
    from students s left join homework_submissions x on x.student_id = s.id and x.homework_id = ${id}
    where s.section_id = ${h.section_id} and s.status = 'active' order by x.status in ('submitted','late') desc nulls last, s.roll_no`;
  const TONE: Record<string, "amber" | "coral" | "mint" | "blue"> = { submitted: "amber", late: "coral", graded: "mint", returned: "mint" };
  return (
    <>
      <PageHeader title={h.title} subtitle={`${h.section} · ${h.subject} · due ${longDate(h.due_on + "T12:00:00")} · ${h.max_points} points`} actions={<ButtonLink href="/teacher/homework" variant="secondary" size="sm">All assignments</ButtonLink>} />
      {sp.created && <div className="mb-4"><Notice>Assignment published. Students and parents have been notified.</Notice></div>}
      {sp.saved && <div className="mb-4"><Notice>{sp.saved === "0" ? "No changes to save." : `${sp.saved} submission${sp.saved === "1" ? "" : "s"} returned with feedback.`}</Notice></div>}
      {sp.error === "range" && <div className="mb-4"><Notice tone="coral">{String(sp.n)} score(s) were not whole numbers between 0 and {h.max_points}.</Notice></div>}
      {instructions && <Card className="mb-6 p-5"><CardHeader title="Instructions" /><p className="mt-2 whitespace-pre-wrap text-[13px] text-ink">{instructions}</p></Card>}
      <form action={gradeSubmissions.bind(null, id)}>
        <Card className="p-5">
          <CardHeader title="Submissions" subtitle={`${h.submitted} of ${h.students} submitted · ${h.to_mark} to mark`} action={<SubmitButton size="sm">Save & return</SubmitButton>} />
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[760px] text-[12px]">
              <thead><tr className="border-b border-line text-left text-[11px] text-muted"><th className="py-2">Student</th><th>Status</th><th>Work</th><th className="w-[90px]">Points</th><th>Feedback</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.student_id} className="border-b border-line align-top">
                    <td className="py-3 pr-3"><p className="font-bold text-ink">{r.full_name}</p><p className="text-muted">Roll {r.roll_no ?? "—"}</p></td>
                    <td className="py-3 pr-3">{r.status ? <Badge tone={TONE[r.status]}>{r.status}</Badge> : <Badge tone="gray">not submitted</Badge>}{r.submitted_at && <p className="mt-1 text-[10px] text-muted">{dateTime(r.submitted_at)}</p>}</td>
                    <td className="max-w-[260px] py-3 pr-3 text-ink">{r.content || <span className="text-muted">—</span>}</td>
                    <td className="py-3 pr-3">{r.sub_id && <Input name={`p_${r.sub_id}`} aria-label={`Points for ${r.full_name}`} defaultValue={r.points ?? ""} inputMode="numeric" className="h-9" />}</td>
                    <td className="py-3">{r.sub_id && <Input name={`f_${r.sub_id}`} aria-label={`Feedback for ${r.full_name}`} defaultValue={r.feedback ?? ""} className="h-9" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </form>
    </>
  );
}
