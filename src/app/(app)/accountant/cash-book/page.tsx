import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { PrintButton } from "@/components/ui/print-button";
import { StatCard } from "@/components/ui/stat";
import { addCashEntry, closeHandover, reversePayment } from "@/lib/actions/finance";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { longDate, pkr, time } from "@/lib/format";
import { schoolClock } from "@/lib/school-filters";

export const metadata: Metadata = { title: "Daily cash book · School Pay" };
const ERR: Record<string, string> = { counted: "Enter the cash counted.", note: "Explain the difference between expected and counted cash.", reason: "Give a reason for the reversal.", description: "Describe the entry.", amount: "Enter an amount.", entry_date: "Entries can't be dated in the future.", closed_month: "That month is closed. Date the entry today, or ask the administrator to reopen the month.", online: "This was paid online. Request a refund instead, so the money goes back through the provider." };

export default async function CashBook({ searchParams }: PageProps<"/accountant/cash-book">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const sp = await searchParams;
  const { today } = await schoolClock(user.schoolId);
  const day = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && sp.date <= today ? sp.date : today;
  const q0 = sql<{ cash: number; cash_n: number; bank: number; bank_n: number; online: number; online_n: number; reversed: number; reversed_n: number; first: string | null; last: string | null }[]>`
    select coalesce(sum(amount) filter (where method = 'cash' and status = 'completed'),0)::float as cash, count(*) filter (where method = 'cash' and status = 'completed')::int as cash_n,
      coalesce(sum(amount) filter (where method in ('bank','card','cheque') and status = 'completed'),0)::float as bank, count(*) filter (where method in ('bank','card','cheque') and status = 'completed')::int as bank_n,
      coalesce(sum(amount) filter (where method = 'online' and status = 'completed'),0)::float as online, count(*) filter (where method = 'online' and status = 'completed')::int as online_n,
      coalesce(sum(amount) filter (where status = 'reversed'),0)::float as reversed, count(*) filter (where status = 'reversed')::int as reversed_n,
      min(receipt_no) as first, max(receipt_no) as last
    from payments where school_id = ${user.schoolId} and received_at >= (${day}::date::timestamp at time zone 'Asia/Karachi') and received_at < ((${day}::date + 1)::timestamp at time zone 'Asia/Karachi')`;
  const q1 = sql<{ id: number; name: string; expected: number; n: number; counted: number | null; note: string | null }[]>`
    select u.id, u.name, coalesce(sum(p.amount),0)::float as expected, count(p.id)::int as n, h.counted::float, h.note
    from payments p join users u on u.id = p.received_by
    left join cash_handovers h on h.cashier_id = u.id and h.on_date = ${day} and h.school_id = ${user.schoolId}
    where p.school_id = ${user.schoolId} and p.method = 'cash' and p.status = 'completed' and p.received_at >= (${day}::date::timestamp at time zone 'Asia/Karachi') and p.received_at < ((${day}::date + 1)::timestamp at time zone 'Asia/Karachi')
    group by u.id, u.name, h.counted, h.note order by u.name`;
  const q2 = sql<{ id: number; description: string; direction: string; amount: number; account: string; ref_type: string; created_at: string }[]>`
    select id, description, direction, amount::float, account, ref_type, created_at::text from cash_book where school_id = ${user.schoolId} and entry_date = ${day} and ref_type <> 'payment' order by id desc`;
  const q3 = sql<{ id: number; receipt_no: string; full_name: string; amount: number; method: string; status: string; received_at: string }[]>`
    select p.id, p.receipt_no, s.full_name, p.amount::float, p.method, p.status, p.received_at::text from payments p join students s on s.id = p.student_id
    where p.school_id = ${user.schoolId} and p.received_at >= (${day}::date::timestamp at time zone 'Asia/Karachi') and p.received_at < ((${day}::date + 1)::timestamp at time zone 'Asia/Karachi') order by p.received_at desc limit 40`;
  const [[t], cashiers, entries, receipts] = await Promise.all([q0, q1, q2, q3]);
  const diff = cashiers.reduce((a, c) => a + (c.counted === null ? 0 : c.counted - c.expected), 0);
  const open = cashiers.filter((c) => c.counted === null);
  const reversing = Number(sp.reverse);
  const prev = new Date(new Date(day + "T12:00:00").getTime() - 864e5).toISOString().slice(0, 10);
  const next = new Date(new Date(day + "T12:00:00").getTime() + 864e5).toISOString().slice(0, 10);
  return (
    <>
      <PageHeader title="Daily cash book" subtitle={`${longDate(day + "T12:00:00")} · Cashier reconciliation`} actions={<><ButtonLink href={`/accountant/cash-book?date=${prev}`} size="sm" variant="secondary">← Previous day</ButtonLink>{day < today && <ButtonLink href={`/accountant/cash-book?date=${next}`} size="sm" variant="secondary">Next day →</ButtonLink>}<PrintButton /></>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.closed && <div className="mb-4"><Notice>Handover recorded.</Notice></div>}
      {sp.added && <div className="mb-4"><Notice>Entry added to the cash book.</Notice></div>}
      {typeof sp.reversed === "string" && <div className="mb-4"><Notice tone={sp.reversed ? "mint" : "amber"}>{sp.reversed ? `Receipt ${sp.reversed} reversed and the invoice reopened.` : "That receipt could not be reversed. It may already be reversed, or a refund for it is still open."}</Notice></div>}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Cash receipts" value={pkr(t.cash, { compact: true })} note={`${t.cash_n} receipts`} />
        <StatCard label="Bank / card" value={pkr(t.bank + t.online, { compact: true })} note={`${t.bank_n + t.online_n} receipts`} tone="blue" />
        <StatCard label="Reversed" value={pkr(t.reversed, { compact: true })} note={t.reversed_n ? `${t.reversed_n} reversal${t.reversed_n > 1 ? "s" : ""}` : "No reversals"} tone="amber" />
        <StatCard label="Difference" value={pkr(Math.abs(open.length ? open.reduce((a, c) => a + c.expected, 0) : diff), { compact: true })} note={open.length ? `${open.length} handover${open.length > 1 ? "s" : ""} open` : Math.abs(diff) > 0.5 ? "Needs review" : "Balanced"} tone={open.length || Math.abs(diff) > 0.5 ? "coral" : "brand"} />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="p-6">
          <CardHeader title="Cashier handover" subtitle="Expected amount and status" />
          <ul className="mt-4 divide-y divide-line">
            {cashiers.length === 0 && <li className="py-3 text-[13px] text-muted">No cash received on this day.</li>}
            {cashiers.map((c) => (
              <li key={c.id} className="py-3 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div><p className="font-bold text-ink">{c.name}</p><p className="text-[12px] text-muted">{pkr(c.expected)} expected · {c.n} receipts{c.counted !== null && ` · counted ${pkr(c.counted)}`}{c.note ? ` · ${c.note}` : ""}</p></div>
                  {c.counted !== null ? <Badge tone={Math.abs(c.counted - c.expected) > 0.5 ? "amber" : "mint"}>{Math.abs(c.counted - c.expected) > 0.5 ? `Short ${pkr(c.expected - c.counted)}` : "Complete"}</Badge> : <Badge tone="amber">Pending</Badge>}
                </div>
                {c.counted === null && (
                  <form action={closeHandover.bind(null, c.id, day)} className="mt-2 flex flex-wrap items-end gap-2">
                    <Input name="counted" aria-label={`Cash counted for ${c.name}`} placeholder="Cash counted" inputMode="decimal" className="h-9 w-[150px]" defaultValue={Number(sp.cashier) === c.id ? undefined : c.expected} />
                    <Input name="note" aria-label="Note" placeholder="Note (required if different)" className="h-9 w-[220px]" />
                    <Button size="sm">Reconcile</Button>
                  </form>
                )}
              </li>
            ))}
            <li className="flex justify-between py-3 text-[13px]"><span className="font-bold text-ink">Online payments</span><span className="text-muted">{pkr(t.online)} settled · {t.online_n}</span></li>
            <li className="flex justify-between py-3 text-[13px]"><span className="font-bold text-ink">Receipt sequence</span><span className="text-muted">{t.first ? `${t.first} to ${t.last}` : "—"}</span></li>
          </ul>
        </Card>
        <Card className="h-fit p-6">
          <CardHeader title="Add entry" subtitle="Petty cash, bank deposits and other movements" />
          <form action={addCashEntry} className="mt-4 space-y-3">
            <FormField label="Description" name="description"><Input id="description" name="description" required /></FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Direction" name="direction"><Select id="direction" name="direction"><option value="out">Money out</option><option value="in">Money in</option></Select></FormField>
              <FormField label="Account" name="account"><Select id="account" name="account"><option value="cash">Cash</option><option value="bank">Bank</option></Select></FormField>
              <FormField label="Amount" name="amount"><Input id="amount" name="amount" inputMode="decimal" required /></FormField>
              <FormField label="Date" name="entry_date"><Input id="entry_date" name="entry_date" type="date" max={today} defaultValue={day} /></FormField>
            </div>
            <Button className="w-full">Add entry</Button>
          </form>
          {entries.length > 0 && <ul className="mt-4 divide-y divide-line border-t border-line">{entries.map((e) => <li key={e.id} className="flex justify-between py-2 text-[12px]"><span>{e.description} <span className="text-muted">· {e.account}</span></span><span className={e.direction === "in" ? "font-bold text-brand" : "font-bold text-[#a23b22]"}>{e.direction === "in" ? "+" : "−"}{pkr(e.amount)}</span></li>)}</ul>}
        </Card>
      </div>
      <Card className="mt-6 p-6">
        <CardHeader title="Receipts" subtitle={`${receipts.length} on this day`} />
        <ul className="mt-3 divide-y divide-line">
          {receipts.map((r) => (
            <li key={r.id} className="py-2 text-[12px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link href={`/receipts/${r.receipt_no}`} className="hover:text-brand"><span className="font-bold text-ink">{r.receipt_no}</span> · {r.full_name} · {r.method} · {time(r.received_at)}</Link>
                <span className="flex items-center gap-2"><span className="font-bold">{pkr(r.amount)}</span>{r.status !== "completed" ? <Badge tone="coral">{r.status}</Badge> : <Link href={`/accountant/cash-book?date=${day}&reverse=${r.id}#r${r.id}`} className="text-[11px] font-bold text-[#a23b22]">Reverse</Link>}</span>
              </div>
              {reversing === r.id && r.status === "completed" && (
                <form id={`r${r.id}`} action={reversePayment.bind(null, r.id)} className="mt-2 flex flex-wrap gap-2 rounded-12 bg-coral-soft p-3">
                  <Input name="reason" aria-label="Reason for reversal" placeholder="Reason (e.g. cheque bounced)" className="h-9 flex-1" />
                  <Button size="sm" variant="danger">Reverse receipt</Button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
