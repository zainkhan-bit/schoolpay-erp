import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Bars } from "@/components/ui/bars";
import { ArrowLink, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { StatCard } from "@/components/ui/stat";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, pkr } from "@/lib/format";

export const metadata: Metadata = { title: "Finance dashboard · School Pay" };

export default async function FinanceHome() {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const [k] = await sql<{ today: number; today_n: number; month: number; billed: number; collected: number; outstanding: number; accounts: number; overdue: number; overdue_amt: number; expenses: number; pending_exp: number; unreconciled: number; refunds: number }[]>`
    with day as (select (date_trunc('day', now() at time zone 'Asia/Karachi') at time zone 'Asia/Karachi') as start),
    pay as (
      select coalesce(sum(amount) filter (where received_at >= (select start from day)), 0)::float as today,
        count(*) filter (where received_at >= (select start from day))::int as today_n,
        coalesce(sum(amount) filter (where received_at >= date_trunc('month', now())), 0)::float as month
      from payments where school_id = ${user.schoolId} and status = 'completed' and received_at >= least(date_trunc('month', now()), (select start from day))),
    inv as (
      select coalesce(sum(amount - discount + fine) filter (where status <> 'void'), 0)::float as billed,
        coalesce(sum(paid) filter (where status <> 'void'), 0)::float as collected,
        coalesce(sum(amount - discount + fine - paid) filter (where status in ('unpaid','partial','overdue')), 0)::float as outstanding,
        count(distinct student_id) filter (where status in ('unpaid','partial','overdue'))::int as accounts,
        count(*) filter (where status = 'overdue')::int as overdue,
        coalesce(sum(amount - discount + fine - paid) filter (where status = 'overdue'), 0)::float as overdue_amt
      from invoices where school_id = ${user.schoolId})
    select pay.*, inv.*,
      (select coalesce(sum(amount),0) from expenses where school_id = ${user.schoolId} and spent_on >= date_trunc('month', current_date) and status <> 'rejected')::float as expenses,
      (select count(*) from expenses where school_id = ${user.schoolId} and status = 'pending')::int as pending_exp,
      (select count(*) from payments where school_id = ${user.schoolId} and method = 'online' and status = 'completed' and not reconciled)::int as unreconciled,
      (select count(*) from refunds where school_id = ${user.schoolId} and status = 'pending')::int as refunds
    from pay, inv`;
  const trend = await sql<{ label: string; value: number }[]>`
    with p as (select date_trunc('month', received_at) as m, sum(amount) as total from payments
      where school_id = ${user.schoolId} and status = 'completed' and received_at >= date_trunc('month', now()) - interval '5 months' group by 1)
    select to_char(m, 'Mon') as label, coalesce((select total from p where p.m = g.m), 0)::float as value
    from generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') g(m) order by g.m`;
  const recent = await sql<{ receipt_no: string; full_name: string; amount: number; method: string; received_at: string }[]>`
    select p.receipt_no, s.full_name, p.amount::float, p.method, p.received_at::text from payments p join students s on s.id = p.student_id
    where p.school_id = ${user.schoolId} and p.status = 'completed' order by p.received_at desc limit 6`;
  return (
    <>
      <PageHeader title="Finance dashboard" subtitle={`${pkr(k.today)} collected today from ${k.today_n} receipts`} actions={<ButtonLink href="/accountant/collect" size="sm">Receive payment</ButtonLink>} />
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Collected this month" value={pkr(k.month, { compact: true })} note={`${k.billed ? Math.round((100 * k.collected) / k.billed) : 0}% of all billing collected`} live />
        <StatCard label="Outstanding" value={pkr(k.outstanding, { compact: true })} note={`${k.accounts} accounts`} tone="amber" />
        <StatCard label="Past due" value={k.overdue} note={pkr(k.overdue_amt, { compact: true })} tone="coral" />
        <StatCard label="Expenses this month" value={pkr(k.expenses, { compact: true })} note={`${k.pending_exp} awaiting approval`} tone="blue" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="p-6">
          <CardHeader title="Collections" subtitle="Last six months" />
          <div className="mt-4"><Bars data={trend.map((t) => ({ label: t.label, value: t.value }))} format={(v: number) => pkr(v, { compact: true })} /></div>
        </Card>
        <Card className="p-6">
          <CardHeader title="Needs attention" />
          <ul className="mt-3 space-y-3 text-[13px]">
            <li className="flex justify-between"><Link href="/accountant/invoices?status=overdue" className="font-bold text-brand">Overdue invoices</Link><span>{k.overdue}</span></li>
            <li className="flex justify-between"><Link href="/accountant/expenses?status=pending" className="font-bold text-brand">Expenses to approve</Link><span>{k.pending_exp}</span></li>
            <li className="flex justify-between"><Link href="/accountant/reconciliation" className="font-bold text-brand">Online payments to reconcile</Link><span>{k.unreconciled}</span></li>
            <li className="flex justify-between"><Link href="/accountant/reconciliation#refunds" className="font-bold text-brand">Refund requests</Link><span>{k.refunds}</span></li>
            <li className="flex justify-between"><Link href="/accountant/cash-book" className="font-bold text-brand">Today’s cash book</Link><span>{pkr(k.today, { compact: true })}</span></li>
          </ul>
        </Card>
      </div>
      <Card className="mt-6 p-6">
        <CardHeader title="Latest receipts" action={<ArrowLink href="/accountant/cash-book">Cash book</ArrowLink>} />
        <ul className="mt-3 divide-y divide-line">{recent.map((r) => <li key={r.receipt_no}><Link href={`/receipts/${r.receipt_no}`} className="flex justify-between gap-3 py-3 text-[13px] hover:text-brand"><span><span className="font-bold text-ink">{r.full_name}</span> <span className="text-muted">· {r.receipt_no} · {r.method}</span></span><span className="font-bold">{pkr(r.amount)} <span className="font-normal text-muted">· {ago(r.received_at)}</span></span></Link></li>)}</ul>
      </Card>
    </>
  );
}
