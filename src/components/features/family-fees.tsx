import Link from "next/link";
import { ChildSwitcher, FamilyPage, SimpleTable } from "@/components/features/family-page";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { checkoutOptions, FAMILY, feesPath } from "@/lib/checkout";
import { displayInvoiceStatus, OPEN_INVOICE_STATUSES, payableInvoice } from "@/lib/fees-core";
import { getSetting } from "@/lib/settings";
import { sql } from "@/lib/db";
import { familyText } from "@/lib/family-language";
import { num, pkrExact as pkr } from "@/lib/format";
import { resolveChild } from "@/lib/queries/family";

const ERRORS: Record<string, string> = {
  invoice: "That invoice is not open for payment on this account.",
  session: "The payment session expired or was already used. Start the payment again.",
  unavailable: "Online checkout is unavailable. Contact the school accounts office.",
  paid: "This invoice is already fully paid.",
};

const OPEN: Record<string, string> = { created: "Reference needed", processing: "Awaiting confirmation", review: "Under review" };

/** Fees and receipts, shared by the parent and student portals. */
export async function FamilyFees({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const user = await requireSchoolUser([...FAMILY]);
  const { t, date, state, title } = familyText(user.locale);
  const base = feesPath(user);
  const { children, child } = await resolveChild(user, sp.child);
  const { timezone } = await getSetting(user.schoolId, "localization");
  const schoolDate = new Date().toLocaleDateString("en-CA", { timeZone: timezone });
  const [invoices, payments, concessions, [totals], [next], [paidYear]] = await Promise.all([
    sql<{ invoice_no: string; period: string; due_on: string; total: number; balance: number; status: string }[]>`
      select invoice_no, period, due_on::text, (amount - discount + fine)::float as total, (amount - discount + fine - paid)::float as balance, status
      from invoices where student_id = ${child.id} and school_id = ${user.schoolId} order by due_on desc, id desc limit 12`,
    sql<{ receipt_no: string; amount: number; method: string; gateway: string | null; paid_at: string; status: string; invoice_no: string | null }[]>`
      select p.receipt_no, p.amount::float, p.method, p.gateway, p.received_at::text as paid_at, p.status, i.invoice_no
      from payments p left join invoices i on i.id = p.invoice_id where p.student_id = ${child.id} order by p.received_at desc limit 10`,
    sql<{ kind: string; percent: number }[]>`select kind, percent::float from concessions where student_id = ${child.id} and status = 'approved'`,
    sql<{ count: number; balance: number }[]>`select count(*)::int as count, coalesce(sum(amount-discount+fine-paid), 0)::float as balance
      from invoices where school_id = ${user.schoolId} and student_id = ${child.id} and status in ${sql(OPEN_INVOICE_STATUSES)} and amount-discount+fine-paid > 0`,
    sql<{ invoice_no: string; due_on: string }[]>`select invoice_no, due_on::text from invoices
      where school_id = ${user.schoolId} and student_id = ${child.id} and status in ${sql(OPEN_INVOICE_STATUSES)} and amount-discount+fine-paid > 0
      order by due_on, id limit 1`,
    sql<{ amount: number; count: number }[]>`select coalesce(sum(amount),0)::float as amount, count(*)::int as count from payments
      where school_id = ${user.schoolId} and student_id = ${child.id} and status = 'completed'
      and (received_at at time zone ${timezone})::date >= date_trunc('year', ${schoolDate}::date)`,
  ]);
  const outstanding = totals.balance;
  const [{ options }, attempts] = await Promise.all([
    checkoutOptions(user.schoolId),
    // Only the person who started a payment can open it; the rest of the family sees the invoice itself change.
    sql<{ id: string; reference: string; amount: number; gateway: string; status: string; mode: string; created_at: string; invoice_no: string }[]>`
      select p.id, p.reference, p.amount, p.gateway, p.status, p.mode, p.created_at::text, i.invoice_no from payment_intents p join invoices i on i.id = p.invoice_id
      where i.student_id = ${child.id} and p.school_id = ${user.schoolId} and p.created_by = ${user.id} and p.mode <> 'demo' and (p.status in ('processing','review') or (p.mode = 'manual' and p.status = 'created' and p.expires_at > now())) order by p.created_at desc limit 5`,
  ]);
  const checkout = options.length > 0, live = options.some((o) => o.account.environment !== "demo");
  const days = next ? Math.round((Date.parse(next.due_on) - Date.parse(schoolDate)) / 864e5) : 0;
  const scholarship = concessions.reduce((a, c) => a + c.percent, 0);

  return (
    <>
      <PageHeader title={t("Fees and receipts")} subtitle={t("View dues, pay securely and download verified receipts.")} />
      <ChildSwitcher t={t} kids={children} current={child.id} base={base} />
      {typeof sp.error === "string" && ERRORS[sp.error] && <div className="mb-4"><Notice tone="coral">{t(ERRORS[sp.error])}</Notice></div>}
      <FamilyPage t={t}
        stats={[
          { label: t("Outstanding"), value: pkr(outstanding), note: totals.count ? t("Open invoices: {n}", { n: totals.count }) : t("Nothing due"), tone: outstanding ? "amber" : "brand" },
          { label: t("Paid this year"), value: pkr(paidYear.amount), note: t("Payments: {n}", { n: paidYear.count }) },
          { label: t("Next due"), value: next ? date(next.due_on + "T12:00:00") : "—", note: next ? (days < 0 ? t("{n} days overdue", { n: -days }) : t("{n} days remaining", { n: days })) : t("No upcoming dues"), tone: next && days < 0 ? "coral" : "blue" },
          { label: t("Scholarship"), value: scholarship ? `${num(scholarship)}%` : t("None"), note: concessions.length ? concessions.map((c) => title(c.kind)).join(", ") : t("Ask the accounts office") },
        ]}
        title={t("Invoice history")}
        table={<SimpleTable t={t} head={[t("Invoice"), t("Period"), t("Amount"), t("Status"), ""]} rows={invoices.map((i) => [
          <Link key="i" href={`/invoices/${i.invoice_no}`} className="font-bold text-ink hover:text-brand">{i.invoice_no}</Link>,
          i.period, pkr(i.total), <StatusBadge key="s" status={displayInvoiceStatus(i, schoolDate)} label={state(displayInvoiceStatus(i, schoolDate))} />,
          checkout && payableInvoice(i) ? <ButtonLink key="p" size="sm" href={`${base}/pay/${i.invoice_no}`}>{t("Pay {amount}", { amount: pkr(i.balance) })}</ButtonLink> : <span key="p" className="text-[11px] text-muted">{i.status === "void" ? t("Voided") : payableInvoice(i) ? t("Pay at school") : t("Settled")}</span>,
        ])} />}
        updatesTitle={t("Payment options")}
        updates={[
          next && checkout ? <Link key="1" href={`${base}/pay/${next.invoice_no}`} className="hover:text-brand">{live ? t("Pay online") : t("Try demo checkout")}</Link> : t("Online checkout is unavailable"),
          t("Pay cash at the school accounts office and collect a printed receipt"),
          <Link key="3" href={`/inbox`} className="hover:text-brand">{t("Request an instalment plan from the accounts office")}</Link>,
        ]}
        quick={[
          ...(next && checkout ? [{ label: t("Pay fees"), note: live ? [...new Set(options.map((o) => o.name))].slice(0, 2).join(", ") : t("Demo checkout"), href: `${base}/pay/${next.invoice_no}` }] : []),
          { label: t("Message accounts"), note: t("Questions about a bill"), href: "/inbox" },
          ...(user.role === "parent" ? [{ label: t("Attendance"), note: t("Daily register"), href: `/parent/attendance?child=${child.id}` }] : []),
          { label: t("Results"), note: t("Latest report card"), href: user.role === "parent" ? `/parent/results?child=${child.id}` : "/student/results" },
        ]}
      >
        {attempts.length > 0 && <Card className="p-6">
          <CardHeader title={t("Payments in progress")} subtitle={t("These are not receipts yet")} />
          <div className="mt-4"><SimpleTable t={t} head={[t("Reference"), t("Started"), t("Invoice"), t("Amount"), t("Status")]} rows={attempts.map((a) => [
            <Link key="r" href={`${base}/pay/${a.invoice_no}/pending?intent=${a.id}`} className="font-bold text-ink hover:text-brand">{a.reference}</Link>,
            date(a.created_at), a.invoice_no, `${pkr(a.amount)} · ${a.gateway}`, <StatusBadge key="s" status="pending" label={a.mode === "manual" && a.status === "processing" ? t("Awaiting verification") : t(OPEN[a.status])} />,
          ])} /></div>
        </Card>}
        <Card className="p-6" id="history">
          <CardHeader title={t("Payment history")} subtitle={t("Receipts are verifiable with the QR code on each copy")} />
          <div className="mt-4">
            <SimpleTable t={t} head={[t("Receipt"), t("Date"), t("Invoice"), t("Method"), t("Amount"), t("Status")]} empty={t("No payments yet.")} rows={payments.map((p) => [
              <Link key="r" href={`/receipts/${p.receipt_no}`} className="font-bold text-ink hover:text-brand">{p.receipt_no}</Link>,
              date(p.paid_at), p.invoice_no ?? "—", p.gateway ? `${title(p.method)} · ${p.gateway}` : title(p.method), pkr(p.amount), <StatusBadge key="s" status={p.status} label={state(p.status)} />,
            ])} />
          </div>
        </Card>
      </FamilyPage>
    </>
  );
}
