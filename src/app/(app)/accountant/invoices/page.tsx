import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { StatCard } from "@/components/ui/stat";
import { Tabs } from "@/components/ui/tabs";
import { generateInvoices, markOverdue, remindFamilies } from "@/lib/actions/finance";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dayMonth, pkr } from "@/lib/format";
import { FilterForm } from "@/components/ui/filter-form";

export const metadata: Metadata = { title: "Invoices & reminders · School Pay" };
const ERR: Record<string, string> = { month: "Choose a billing month.", exists: "Every student with a monthly fee already has an invoice for that month.", select: "Select at least one family." };

export default async function InvoicesPage({ searchParams }: PageProps<"/accountant/invoices">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const sp = await searchParams;
  const status = (["due", "overdue", "all"] as const).find((s) => s === sp.status) ?? "all";
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const q0 = sql<{ period: string; issued: number; billed: number; collected: number }[]>`
    select period, count(*)::int as issued, sum(amount - discount + fine)::float as billed, sum(paid)::float as collected from invoices
    where school_id = ${user.schoolId} and status <> 'void' and kind = 'fees' group by period order by max(issued_on) desc limit 1`;
  const q1 = sql<{ outstanding: number; accounts: number; overdue: number; overdue_amt: number }[]>`
    select coalesce(sum(amount - discount + fine - paid) filter (where status in ('unpaid','partial','overdue')),0)::float as outstanding,
      count(distinct student_id) filter (where status in ('unpaid','partial','overdue'))::int as accounts,
      count(*) filter (where status = 'overdue')::int as overdue, coalesce(sum(amount - discount + fine - paid) filter (where status = 'overdue'),0)::float as overdue_amt
    from invoices where school_id = ${user.schoolId}`;
  const q2 = sql<{ id: number; name: string; user_id: number | null; children: string; balance: number; oldest_due: string; months: number; overdue: boolean }[]>`
    select g.id, g.name, g.user_id, string_agg(distinct s.full_name, ', ') as children, sum(i.amount - i.discount + i.fine - i.paid)::float as balance,
      min(i.due_on)::text as oldest_due, count(distinct i.period)::int as months, bool_or(i.status = 'overdue') as overdue
    from guardians g join students s on s.guardian_id = g.id join invoices i on i.student_id = s.id and i.status in ('unpaid','partial','overdue')
    where g.school_id = ${user.schoolId} ${q ? sql`and (g.name ilike ${"%" + q + "%"} or s.full_name ilike ${"%" + q + "%"} or i.invoice_no ilike ${"%" + q + "%"})` : sql``}
    group by g.id having ${status === "overdue" ? sql`bool_or(i.status = 'overdue')` : status === "due" ? sql`not bool_or(i.status = 'overdue')` : sql`true`}
    order by bool_or(i.status = 'overdue') desc, sum(i.amount - i.discount + i.fine - i.paid) desc limit 60`;
  const [[latest], [o], families] = await Promise.all([q0, q1, q2]);
  const nextMonth = new Date(); nextMonth.setMonth(nextMonth.getMonth() + 1);
  const pct = latest?.billed ? Math.round((100 * latest.collected) / latest.billed) : 0;
  return (
    <>
      <PageHeader title="Invoices & reminders" subtitle="Billing, balances and family follow-up" actions={<>{latest && <ButtonLink href={`/print/vouchers?period=${encodeURIComponent(latest.period)}&open=1`} size="sm" variant="secondary">Print vouchers</ButtonLink>}<form action={markOverdue}><Button size="sm" variant="secondary">Mark past-due as overdue</Button></form></>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.generated && <div className="mb-4"><Notice>{sp.generated} invoices generated for {String(sp.period)}. Families can pay online straight away.</Notice></div>}
      {sp.reminded && <div className="mb-4"><Notice>Reminders sent to {sp.reminded} famil{sp.reminded === "1" ? "y" : "ies"}.</Notice></div>}
      {sp.overdue && <div className="mb-4"><Notice>{sp.overdue} invoice(s) marked overdue.{Number(sp.fined) > 0 ? ` Late fee added to ${sp.fined} invoice(s).` : ""}</Notice></div>}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Issued" value={(latest?.issued ?? 0).toLocaleString()} note={latest?.period ?? "No invoices yet"} />
        <StatCard label="Collected" value={pkr(latest?.collected ?? 0, { compact: true })} note={`${pct}% of ${latest?.period ?? "billing"}`} tone="blue" />
        <StatCard label="Outstanding" value={pkr(o.outstanding, { compact: true })} note={`${o.accounts} accounts`} tone="amber" />
        <StatCard label="Past due" value={o.overdue} note={pkr(o.overdue_amt, { compact: true })} tone="coral" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-6">
          <CardHeader title="Receivables queue" subtitle="Families by balance age" />
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <Tabs current={status} items={[{ label: "All", value: "all", href: "/accountant/invoices" }, { label: "Due", value: "due", href: "/accountant/invoices?status=due" }, { label: "Overdue", value: "overdue", href: "/accountant/invoices?status=overdue" }]} />
            <FilterForm action="/accountant/invoices" className="flex gap-2"><input type="hidden" name="status" value={status} /><Input name="q" defaultValue={q} placeholder="Family, student or invoice" aria-label="Search" className="h-9 w-[220px]" /><Button size="sm" variant="secondary">Search</Button></FilterForm>
          </div>
          <form action={remindFamilies}>
            <ul className="mt-4 divide-y divide-line">
              {families.map((f) => (
                <li key={f.id} className="grid grid-cols-[24px_1.3fr_1fr_90px_90px] items-center gap-3 py-3 text-[13px]">
                  <input type="checkbox" name="guardian" value={f.id} aria-label={`Select ${f.name}`} />
                  <span><span className="block font-bold text-ink">{f.name.split(" ").at(-1)} family</span><span className="block truncate text-[11px] text-muted">{f.children}</span></span>
                  <span className="text-[12px] text-muted">{pkr(f.balance)} · {f.months > 1 ? `${f.months} months` : `Due ${dayMonth(f.oldest_due + "T12:00:00")}`}</span>
                  <Badge tone={f.overdue ? "coral" : "amber"}>{f.overdue ? "Overdue" : "Due"}</Badge>
                  <Link href={`/accountant/collect?family=${f.id}`} className="text-right text-[12px] font-bold text-brand">Open →</Link>
                </li>
              ))}
            </ul>
            {families.length > 0 && <div className="mt-4 flex justify-end"><Button size="sm">Send reminder to selected</Button></div>}
          </form>
        </Card>
        <Card className="h-fit p-6">
          <CardHeader title="Generate invoices" subtitle="Monthly fees from the fee structure, less approved concessions" />
          <form action={generateInvoices} className="mt-4 space-y-3">
            <FormField label="Billing month" name="month"><Input id="month" name="month" type="month" defaultValue={nextMonth.toISOString().slice(0, 7)} required /></FormField>
            <FormField label="Due day" name="due_day"><Select id="due_day" name="due_day" defaultValue="10">{[5, 10, 15, 20].map((d) => <option key={d} value={d}>{d}th of the month</option>)}</Select></FormField>
            <Button className="w-full">Generate invoices</Button>
          </form>
          <div className="mt-4 flex flex-wrap gap-2"><ButtonLink href="/accountant/fee-structure" size="sm" variant="secondary">Fee structure</ButtonLink><ButtonLink href="/accountant/concessions" size="sm" variant="secondary">Concessions</ButtonLink></div>
        </Card>
      </div>
    </>
  );
}
