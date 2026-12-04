import type { Metadata } from "next";
import Link from "next/link";
import { ChildSwitcher, FamilyPage, SimpleTable } from "@/components/features/family-page";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date, num, pkr, titleCase, todayISO } from "@/lib/format";
import { resolveChild } from "@/lib/queries/family";

export const metadata: Metadata = { title: "Fees & receipts · School Pay" };

const ERRORS: Record<string, string> = {
  invoice: "That invoice is not open for payment on this account.",
  session: "The payment session expired or was already used. Start the payment again.",
  paid: "This invoice is already fully paid.",
};

export default async function ParentFees({ searchParams }: PageProps<"/parent/fees">) {
  const user = await requireSchoolUser(["parent"]);
  const sp = await searchParams;
  const { children, child } = await resolveChild(user, sp.child);
  const [invoices, payments, concessions] = await Promise.all([
    sql<{ invoice_no: string; period: string; due_on: string; total: number; balance: number; status: string }[]>`
      select invoice_no, period, due_on::text, (amount - discount + fine)::float as total, (amount - discount + fine - paid)::float as balance, status
      from invoices where student_id = ${child.id} and status <> 'cancelled' order by due_on desc limit 12`,
    sql<{ receipt_no: string; amount: number; method: string; gateway: string | null; paid_at: string; status: string; invoice_no: string | null }[]>`
      select p.receipt_no, p.amount::float, p.method, p.gateway, p.received_at::text as paid_at, p.status, i.invoice_no
      from payments p left join invoices i on i.id = p.invoice_id where p.student_id = ${child.id} order by p.received_at desc limit 10`,
    sql<{ kind: string; percent: number }[]>`select kind, percent::float from concessions where student_id = ${child.id} and status = 'approved'`,
  ]);
  const open = invoices.filter((i) => ["unpaid", "partial", "overdue"].includes(i.status));
  const outstanding = open.reduce((a, i) => a + i.balance, 0);
  const next = [...open].sort((a, b) => a.due_on.localeCompare(b.due_on))[0];
  const year = new Date().getFullYear();
  const paidYear = payments.filter((p) => p.status === "completed" && p.paid_at.startsWith(String(year)));
  const days = next ? Math.round((Date.parse(next.due_on) - Date.parse(todayISO())) / 864e5) : 0;
  const scholarship = concessions.reduce((a, c) => a + c.percent, 0);

  return (
    <>
      <PageHeader title="Fees and receipts" subtitle="View dues, pay securely and download verified receipts." />
      <ChildSwitcher kids={children} current={child.id} base="/parent/fees" />
      {typeof sp.error === "string" && ERRORS[sp.error] && <div className="mb-4"><Notice tone="coral">{ERRORS[sp.error]}</Notice></div>}
      <FamilyPage
        stats={[
          { label: "Outstanding", value: pkr(outstanding), note: open.length ? `${open.length} open invoice${open.length > 1 ? "s" : ""}` : "Nothing due", tone: outstanding ? "amber" : "brand" },
          { label: "Paid this year", value: pkr(paidYear.reduce((a, p) => a + p.amount, 0)), note: `${paidYear.length} successful payment${paidYear.length === 1 ? "" : "s"}` },
          { label: "Next due", value: next ? date(next.due_on + "T12:00:00") : "—", note: next ? (days < 0 ? `${-days} days overdue` : `${days} days remaining`) : "No upcoming dues", tone: next && days < 0 ? "coral" : "blue" },
          { label: "Scholarship", value: scholarship ? `${num(scholarship)}%` : "None", note: concessions.length ? concessions.map((c) => titleCase(c.kind)).join(", ") : "Ask the accounts office" },
        ]}
        title="Invoice history"
        table={<SimpleTable head={["Invoice", "Period", "Amount", "Status", ""]} rows={invoices.map((i) => [
          <Link key="i" href={`/invoices/${i.invoice_no}`} className="font-bold text-ink hover:text-brand">{i.invoice_no}</Link>,
          i.period, pkr(i.total), <StatusBadge key="s" status={i.status} />,
          i.balance > 0 && i.status !== "paid" ? <ButtonLink key="p" size="sm" href={`/parent/fees/pay/${i.invoice_no}`}>Pay {pkr(i.balance)}</ButtonLink> : <span key="p" className="text-[11px] text-muted">Settled</span>,
        ])} />}
        updatesTitle="Payment options"
        updates={[
          next ? <Link key="1" href={`/parent/fees/pay/${next.invoice_no}`} className="hover:text-brand">Pay online · JazzCash, Easypaisa or bank transfer</Link> : "Pay online · JazzCash, Easypaisa or bank transfer",
          "Pay cash at the school accounts office and collect a printed receipt",
          <Link key="3" href={`/inbox`} className="hover:text-brand">Request an instalment plan from the accounts office</Link>,
        ]}
        quick={[
          { label: "Pay fees", note: "Secure checkout", href: next ? `/parent/fees/pay/${next.invoice_no}` : "/parent/fees" },
          { label: "Message accounts", note: "Questions about a bill", href: "/inbox" },
          { label: "Attendance", note: "Daily register", href: `/parent/attendance?child=${child.id}` },
          { label: "Results", note: "Latest report card", href: `/parent/results?child=${child.id}` },
        ]}
      >
        <Card className="p-6" id="history">
          <CardHeader title="Payment history" subtitle="Receipts are verifiable with the QR code on each copy" />
          <div className="mt-4">
            <SimpleTable head={["Receipt", "Date", "Invoice", "Method", "Amount", "Status"]} empty="No payments yet." rows={payments.map((p) => [
              <Link key="r" href={`/receipts/${p.receipt_no}`} className="font-bold text-ink hover:text-brand">{p.receipt_no}</Link>,
              date(p.paid_at), p.invoice_no ?? "—", p.gateway ? `${titleCase(p.method)} · ${p.gateway}` : titleCase(p.method), pkr(p.amount), <StatusBadge key="s" status={p.status} />,
            ])} />
          </div>
        </Card>
      </FamilyPage>
    </>
  );
}
