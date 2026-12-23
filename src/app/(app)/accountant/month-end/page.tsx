import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime, pkrExact as pkr } from "@/lib/format";
import { monthRows } from "@/lib/month-close";
import { addMonths, MONTH_STATUS, monthLabel, type Figures } from "@/lib/month-close-core";
import { schoolClock } from "@/lib/school-filters";

export const metadata: Metadata = { title: "Month-end close · School Pay" };

export default async function MonthEnd() {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const [rows, { today }, [first], approved] = await Promise.all([monthRows(user.schoolId), schoolClock(user.schoolId),
    sql<{ m: string | null }[]>`select to_char(min(issued_on), 'YYYY-MM') as m from invoices where school_id = ${user.schoolId}`,
    sql<{ month: string; figures: Figures }[]>`select distinct on (v.fee_month_id) to_char(m.month, 'YYYY-MM') as month, v.figures from fee_month_versions v join fee_months m on m.id = v.fee_month_id where v.school_id = ${user.schoolId} order by v.fee_month_id, v.version desc`]);
  const now = today.slice(0, 7), months: string[] = [];
  for (let m = now; m >= (first.m ?? now) && months.length < 36; m = addMonths(m, -1)) months.push(m);
  const figures = new Map(approved.map((a) => [a.month, a.figures]));
  const list = months.map((month) => { const r = rows.find((x) => x.month === month); return { month, r, status: month === now ? "running" : !r ? "open" : r.status, f: r?.status === "closed" ? figures.get(month) : undefined }; });
  return (
    <>
      <PageHeader title="Month-end close" subtitle="Review a fee month, settle what is open, and have it approved" />
      <Card className="p-6">
        <CardHeader title="Fee months" subtitle="Accountants prepare a month. The administrator approves it. After that, nothing can be dated in it." />
        <div className="mt-3"><DataTable caption="Fee months" rows={list} rowKey={(m) => m.month} columns={[
          { key: "m", header: "Month", cell: (m) => <Link href={`/accountant/month-end/${m.month}`} className="font-bold text-ink hover:text-brand">{monthLabel(m.month)}</Link> },
          { key: "s", header: "Status", cell: (m) => <><Badge tone={MONTH_STATUS[m.status].tone}>{MONTH_STATUS[m.status].label}</Badge>{m.r?.status === "draft" && m.r.version > 0 && <span className="block text-[11px] text-muted">Reopened</span>}</> },
          { key: "c", header: "Collected", align: "right", cell: (m) => m.f ? pkr(-m.f.collections.amount) : <span className="text-muted">—</span> },
          { key: "o", header: "Owed at the end", align: "right", cell: (m) => m.f ? pkr(m.f.closing.amount) : <span className="text-muted">—</span> },
          { key: "w", header: "Who", cell: (m) => m.r?.status === "closed" ? <>{m.r.approver}<span className="block text-[11px] text-muted">{dateTime(m.r.approved_at!)}{m.r.version > 1 ? ` · version ${m.r.version}` : ""}</span></> : m.r?.status === "ready" ? <>{m.r.preparer}<span className="block text-[11px] text-muted">{dateTime(m.r.prepared_at!)}</span></> : <span className="text-muted">—</span> },
        ]} /></div>
      </Card>
    </>
  );
}
