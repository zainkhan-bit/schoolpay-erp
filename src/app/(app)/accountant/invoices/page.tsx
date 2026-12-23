import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { StatCard } from "@/components/ui/stat";
import { Tabs } from "@/components/ui/tabs";
import { generateInvoices, markOverdue, previewInvoices, remindFamilies } from "@/lib/actions/finance";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { FEE_KINDS, type FeeKind } from "@/lib/fee-periods";
import { feesDue } from "@/lib/fee-run";
import { dayMonth, pkr } from "@/lib/format";
import { FilterForm } from "@/components/ui/filter-form";

export const metadata: Metadata = { title: "Invoices & reminders · School Pay" };
const ERR: Record<string, string> = { month: "Choose a billing month.", exists: "Nothing left to bill: every student already has these fees for that month.", kinds: "Choose at least one kind of fee.", select: "Select at least one family." };

const KIND: Record<FeeKind, [label: string, note: string]> = {
  monthly: ["Monthly fees", "less approved concessions"], termly: ["Term fees", "once a term"], yearly: ["Yearly fees", "once an academic year"],
  once: ["One-time fees", "students who joined this year"], transport: ["Transport", "monthly fee of the bus route"],
};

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
  const month = typeof sp.preview === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.preview) ? sp.preview : null;
  const kinds = month && typeof sp.kinds === "string" ? FEE_KINDS.filter((k) => String(sp.kinds).split(",").includes(k)) : [...FEE_KINDS];
  const plan = month ? await sql.begin((tx) => feesDue(tx, user.schoolId, month, kinds)) : null;
  const lines = plan?.rows.flatMap((r) => r.lines) ?? [], total = plan?.rows.reduce((a, r) => a + r.amount - r.discount, 0) ?? 0;
  const pct = latest?.billed ? Math.round((100 * latest.collected) / latest.billed) : 0;
  return (
    <>
      <PageHeader title="Invoices & reminders" subtitle="Billing, balances and family follow-up" actions={<>{latest && <ButtonLink href={`/print/vouchers?period=${encodeURIComponent(latest.period)}&open=1`} size="sm" variant="secondary">Print vouchers</ButtonLink>}<form action={markOverdue}><Button size="sm" variant="secondary">Mark past-due as overdue</Button></form></>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.generated && <div className="mb-4"><Notice>{sp.generated} invoices generated for {String(sp.period)}. Families can pay online straight away.</Notice></div>}
      {sp.reminded && <div className="mb-4"><Notice>Reminders sent to {sp.reminded} famil{sp.reminded === "1" ? "y" : "ies"}.{Number(sp.without) > 0 ? ` ${sp.without} without a parent login got none: call them, or invite them to the portal.` : ""}</Notice></div>}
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
          <CardHeader title="Generate invoices" subtitle="What each student still has to be billed for in the month" />
          <form action={generateInvoices} className="mt-4 space-y-3">
            <FormField label="Billing month" name="month"><Input id="month" name="month" type="month" defaultValue={month ?? nextMonth.toISOString().slice(0, 7)} required /></FormField>
            <FormField label="Due day" name="due_day"><Select id="due_day" name="due_day" defaultValue={typeof sp.due === "string" ? sp.due : "10"}>{[5, 10, 15, 20].map((d) => <option key={d} value={d}>{d}th of the month</option>)}</Select></FormField>
            <fieldset><legend className="text-[11px] font-bold text-muted">Include</legend>
              {FEE_KINDS.map((k) => <label key={k} className="mt-2 flex items-start gap-2 text-[12px] text-ink"><input type="checkbox" name="kinds" value={k} defaultChecked={kinds.includes(k)} className="mt-[2px]" /><span>{KIND[k][0]} <span className="text-muted">· {KIND[k][1]}</span></span></label>)}
            </fieldset>
            <Button formAction={previewInvoices} variant="secondary" className="w-full">Preview</Button>
            <Button className="w-full">Generate invoices</Button>
          </form>
          {plan && (
            <div className="mt-4 rounded-12 bg-canvas p-4 text-[12px]" data-testid="invoice-preview">
              <p className="font-bold text-ink">{plan.period}: {plan.rows.length.toLocaleString()} invoices, {pkr(total)}</p>
              <ul className="mt-2 space-y-1">
                {FEE_KINDS.map((k) => { const of = lines.filter((l) => l.kind === k); return of.length ? <li key={k} className="flex justify-between"><span>{KIND[k][0]}{k === "termly" ? `, term ${plan.term}` : ""}</span><span>{pkr(of.reduce((a, l) => a + l.a, 0))}</span></li> : null; })}
                {plan.rows.some((r) => r.discount > 0) && <li className="flex justify-between"><span>Concessions</span><span>−{pkr(plan.rows.reduce((a, r) => a + r.discount, 0))}</span></li>}
              </ul>
              {!plan.year && <p className="mt-2 text-muted">No academic year covers this month, so term and yearly fees are left out. Set it in School setup.</p>}
              <p className="mt-2 text-muted">Nothing is billed until you press Generate invoices.</p>
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-2"><ButtonLink href="/accountant/fee-structure" size="sm" variant="secondary">Fee structure</ButtonLink><ButtonLink href="/accountant/concessions" size="sm" variant="secondary">Concessions</ButtonLink></div>
        </Card>
      </div>
    </>
  );
}
