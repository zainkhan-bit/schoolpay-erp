import Link from "next/link";
import { FamilyPage, SimpleTable } from "@/components/features/family-page";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import type { SessionUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { familyText } from "@/lib/family-language";
import { gradeFor } from "@/lib/grading";
import { getScale } from "@/lib/queries/exams";
import { childResults, type Child } from "@/lib/queries/family";

/** Figma 42 / 46: subject performance for the latest published exam, with messages and assignment progress. */
export async function FamilyResults({ user, child, quick }: { user: SessionUser & { schoolId: number }; child: Child; quick: { label: string; note: string; href: string }[] }) {
  const { t, ago } = familyText(user.locale);
  const [res, scale, msgs, [hw]] = await Promise.all([
    childResults(child.id, user.schoolId),
    getScale(user.schoolId),
    sql<{ name: string; subject: string; body: string; created_at: string; unread: boolean; sender_id: number }[]>`
      select u.name, m.subject, m.body, m.created_at::text, m.read_at is null as unread, m.sender_id from messages m join users u on u.id = m.sender_id
      where m.recipient_id = ${user.id} order by m.created_at desc limit 4`,
    sql<{ done: number; total: number }[]>`
      select count(hs.id) filter (where hs.status in ('submitted','late','graded','returned'))::int as done, count(*)::int as total
      from homework h left join homework_submissions hs on hs.homework_id = h.id and hs.student_id = ${child.id} where h.section_id = ${child.section_id ?? 0}`,
  ]);
  const unread = msgs.filter((m) => m.unread);
  if (!res) return <Card className="p-6"><EmptyState title={t("No published results yet")} body={t("Results appear here as soon as the school publishes an exam.")} /></Card>;
  const delta = res.avg != null && res.prevAvg != null ? res.avg - res.prevAvg : null;
  const top = res.rank && res.classSize ? Math.max(1, Math.round((100 * res.rank) / res.classSize)) : null;
  return (
    <FamilyPage t={t}
      stats={[
        { label: t("Term average"), value: res.avg == null ? "—" : `${res.avg.toFixed(1)}%`, note: delta == null ? res.exam.name : t("{change}% vs {exam}", { change: `${delta >= 0 ? "+" : "−"}${Math.abs(delta).toFixed(1)}`, exam: res.prevExam?.name ?? "" }), tone: delta != null && delta < 0 ? "amber" : "brand" },
        { label: t("Class rank"), value: res.rank ? <bdi key="rank" dir="ltr">{res.rank} / {res.classSize}</bdi> : "—", note: top ? t("Top {n}%", { n: top }) : t("Not ranked") , tone: "blue" },
        { label: t("Assignments"), value: <bdi key="done" dir="ltr">{hw.done} / {hw.total}</bdi>, note: hw.total - hw.done ? t("{n} pending", { n: hw.total - hw.done }) : t("All handed in") },
        { label: t("Unread messages"), value: unread.length, note: unread.length ? t("Senders: {n}", { n: new Set(unread.map((m) => m.sender_id)).size }) : t("Inbox is clear"), tone: unread.length ? "coral" : "brand" },
      ]}
      title={t("Subject performance")}
      subtitle={t("{exam} · verified school records", { exam: res.exam.name })}
      table={<>
        <SimpleTable t={t} head={[t("Subject"), t("Score"), t("Grade"), t("Change"), t("Teacher")]} empty={t("No marks recorded for this exam.")} rows={res.subjects.map((s) => {
          const d = s.pct != null && s.prev != null ? s.pct - s.prev : null;
          return [
            <span key="s" className="font-bold text-ink">{s.subject}</span>,
            s.pct == null ? t("Absent") : `${s.pct}%`, gradeFor(s.pct, scale)?.grade ?? "—",
            d == null ? "—" : <Badge key="d" tone={d >= 0 ? "mint" : "coral"}>{d >= 0 ? "+" : "−"}{Math.abs(d).toFixed(1)}</Badge>,
            s.teacher ?? "—",
          ];
        })} />
        <div className="mt-4 flex justify-end"><ButtonLink size="sm" variant="secondary" href={`/report-cards/${res.exam.id}/${child.id}`}>{t("Open report card")}</ButtonLink></div>
      </>}
      updatesTitle={t("Latest messages")}
      updates={msgs.map((m, i) => <Link key={i} href={`/inbox?with=${m.sender_id}`} className="hover:text-brand"><span className={m.unread ? "font-bold" : ""}>{m.name}</span> · {m.subject || m.body.slice(0, 60)} <span className="text-[11px] text-muted">· {ago(m.created_at)}</span></Link>)}
      quick={quick}
    >
      {res.subjects.some((s) => s.remarks) && (
        <Card className="p-6">
          <CardHeader title={t("Teacher remarks")} />
          <ul className="mt-3 space-y-2 text-[13px]">{res.subjects.filter((s) => s.remarks).map((s) => <li key={s.subject}><span className="font-bold text-ink">{s.subject}:</span> <span className="text-muted">{s.remarks}</span></li>)}</ul>
        </Card>
      )}
    </FamilyPage>
  );
}
