import type { Metadata } from "next";
import Link from "next/link";
import { FamilyPage, SimpleTable, type FamilyStat } from "@/components/features/family-page";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { getChildrenForParent } from "@/lib/access";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { familyText } from "@/lib/family-language";
import { pkr } from "@/lib/format";
import { childrenSnapshot, familyNotices } from "@/lib/queries/family";
import { EmptyState } from "@/components/ui/empty";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = { title: "My children · School Pay" };

const fmt = (v: number | null) => (v === null ? "—" : `${v.toFixed(1)}%`);

export default async function ParentHome() {
  const user = await requireSchoolUser(["parent"]);
  const f = familyText(user.locale), t = f.t;
  const children = await getChildrenForParent(user.id);
  if (!children.length) return <><PageHeader title={t("My children")} /><Card className="p-6"><EmptyState title={t("No children linked yet")} body={t("Ask the school office to link your child’s admission record to this account.")} /></Card></>;
  const snap = new Map((await childrenSnapshot(children.map((c) => c.id))).map((s) => [s.id, s]));
  const ids = children.map((c) => c.id);
  const [notes, notices, unread] = await Promise.all([
    sql<{ text: string; at: string }[]>`
      select su.name || ': ' || m.remarks || ' (' || split_part(s.full_name, ' ', 1) || ')' as text, e.published_at::text as at
      from exam_marks m join subjects su on su.id = m.subject_id join students s on s.id = m.student_id join exams e on e.id = m.exam_id
      where m.student_id in ${sql(ids)} and e.status = 'published' and coalesce(m.remarks, '') <> ''
        and not exists (select 1 from result_holds h where h.exam_id = e.id and h.student_id = m.student_id and h.released_at is null) order by e.starts_on desc, su.name limit 3`,
    familyNotices(user.schoolId, "parents", 3),
    sql<{ n: number }[]>`select count(*)::int as n from messages where recipient_id = ${user.id} and read_at is null`,
  ]);
  const due = [...snap.values()].reduce((a, s) => a + s.due, 0);
  const stats: FamilyStat[] = children.slice(0, 2).map((c) => ({ label: `${c.full_name.split(" ")[0]} · ${c.class_label}`, value: fmt(snap.get(c.id)?.attendance ?? null), note: t("Attendance") }));
  stats.push({ label: t("Fees outstanding"), value: pkr(due), note: due ? t("Dues of {n}", { n: [...snap.values()].filter((s) => s.due > 0).length }) : t("All paid up"), tone: due ? "amber" : "brand" });
  stats.push({ label: t("Unread messages"), value: String(unread[0].n), note: notices.length ? t("{n} school notices", { n: notices.length }) : t("Inbox"), tone: "blue" });
  if (stats.length < 4) stats.unshift({ label: t("Children linked"), value: String(children.length), note: t("On this account") });
  const updates = [...notes.map((n) => n.text), ...notices.map((n) => <Link key={n.id} href="/notifications" className="hover:text-brand">{n.title} <span className="text-[11px] text-muted">· {f.ago(n.published_at)}</span></Link>)].slice(0, 4);

  return (
    <>
      <PageHeader title={t("My children")} subtitle={t("Academic, attendance and fee summary for every linked child.")} />
      <FamilyPage t={t}
        stats={stats}
        title={t("Children snapshot")}
        table={<SimpleTable t={t} head={[t("Child"), t("Class"), t("Average"), t("Attendance"), t("Fees")]} rows={children.map((c) => {
          const s = snap.get(c.id);
          return [
            <Link key="n" href={`/parent/child?child=${c.id}`} className="font-bold text-ink hover:text-brand">{c.full_name}</Link>,
            c.class_label, fmt(s?.avg ?? null), fmt(s?.attendance ?? null),
            s?.due ? <Badge key="f" tone={s.overdue ? "coral" : "amber"}>{t(s.overdue ? "{amount} overdue" : "{amount} due", { amount: pkr(s.due) })}</Badge> : <Badge key="f">{t("Paid")}</Badge>,
          ];
        })} />}
        updatesTitle={t("Recent teacher notes")}
        updates={updates}
        quick={[
          { label: t("Pay fees"), note: t("Secure checkout"), href: "/parent/fees" },
          { label: t("Message teacher"), note: t("Open inbox"), href: "/inbox" },
          { label: t("Download receipt"), note: t("Payment history"), href: "/parent/fees#history" },
          { label: t("Submit leave"), note: t("Tell the class teacher"), href: "/parent/attendance#leave" },
        ]}
      />
    </>
  );
}
