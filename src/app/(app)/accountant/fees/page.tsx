import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { FilterBar, filterHref, FilterSelect, rangeChip, rangeParams, rangeText, yearOptions } from "@/components/ui/filter-bar";
import { Notice } from "@/components/ui/form";
import { Pager } from "@/components/ui/pager";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { DataTable, type Column } from "@/components/ui/table";
import { requireSchoolUser } from "@/lib/auth";
import { date, num, pkr } from "@/lib/format";
import { can } from "@/lib/permissions";
import { FEE_BASES, FEE_STATUSES, financeLogStart, getFeeRecords, readFeeFilter, type FeeRow } from "@/lib/queries/fee-records";
import { pageParam } from "@/lib/school-filters";

export const metadata: Metadata = { title: "Fee records · School Pay" };
const PATH = "/accountant/fees";

export default async function FeeRecordsPage({ searchParams }: PageProps<"/accountant/fees">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const sp = await searchParams;
  const { filter: f, classes, sections } = await readFeeFilter(user.schoolId, sp);
  const [{ rows, totals, page, pageSize }, logStart, canExport] = await Promise.all([
    getFeeRecords(user.schoolId, f, { page: pageParam(sp) }), f.basis === "balance" ? financeLogStart(user.schoolId, f.range.timezone) : null, can(user, "reports.view"),
  ]);
  const params = { basis: f.basis === "due" ? undefined : f.basis, q: f.q, status: f.status, class: f.classId, section: f.sectionId, ...rangeParams(f.range) };
  const payments = f.basis === "paid";
  const basis = FEE_BASES.find(([k]) => k === f.basis)![1];
  const label = <T extends string | number>(list: readonly (readonly [T, string])[], v?: T) => list.find(([k]) => k === v)?.[1];
  const classLabel = classes.find((c) => c.id === f.classId)?.name;
  const sectionLabel = sections.find((s) => s.id === f.sectionId)?.label;

  const student: Column<FeeRow> = { key: "s", header: "Student", cell: (r) => <><Link href={filterHref(PATH, { ...params, q: r.admission_no })} className="font-bold text-ink hover:text-brand">{r.student}</Link><span className="block text-[11px] text-muted">{r.admission_no} · {r.class_label}</span></> };
  const columns: Column<FeeRow>[] = payments ? [
    { key: "r", header: "Receipt", cell: (r) => <Link href={`/receipts/${r.receipt_no}`} className="font-bold text-brand hover:underline">{r.receipt_no}</Link> },
    { key: "d", header: "Payment date", cell: (r) => date(r.received_on) },
    student,
    { key: "i", header: "For", cell: (r) => <>{r.period ?? "—"}<span className="block text-[11px] text-muted">{r.invoice_no}</span></> },
    { key: "m", header: "Method", cell: (r) => <span className="capitalize">{r.method}</span> },
    { key: "a", header: "Received", align: "right", cell: (r) => <span className="font-bold">{pkr(r.received)}</span> },
    { key: "f", header: "Refunded", align: "right", cell: (r) => r.refunded ? pkr(r.refunded) : "—" },
    { key: "st", header: "Invoice today", cell: (r) => r.state ? <StatusBadge status={r.state} /> : "—" },
  ] : [
    { key: "i", header: "Invoice", cell: (r) => <><span className="font-bold">{r.invoice_no}</span><span className="block text-[11px] text-muted">{r.period}</span></> },
    student,
    { key: "o", header: "Issued", cell: (r) => date(r.issued_on) },
    { key: "d", header: "Due", cell: (r) => date(r.due_on) },
    { key: "b", header: "Billed", align: "right", cell: (r) => pkr(r.billed) },
    { key: "p", header: "Paid", align: "right", cell: (r) => pkr(r.paid) },
    { key: "l", header: "Balance", align: "right", cell: (r) => <span className="font-bold">{pkr(r.balance)}</span> },
    { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.state!} label={r.state === "overdue" && r.paid > 0 ? "Overdue, part paid" : undefined} /> },
  ];
  const explain = {
    due: "The range uses each invoice's due date. Paid amounts and statuses are as they stand today.",
    paid: "The range uses the date money was received. Reversed receipts are left out, and refunds are shown beside the receipt they came from. Status is the invoice's status today.",
    balance: `Shows every invoice issued by ${date(f.asOf)} and what was still owed at the end of that day. Only the end of the range is used. Payments, refunds and late fees recorded later are not counted.`,
  }[f.basis];
  return (
    <>
      <PageHeader title="Fee records" subtitle="Invoices, payments and past balances by date, class and student" actions={canExport && !f.range.error && totals.count > 0 ? (
        <a href={filterHref(`${PATH}/export`, params)} download className="inline-flex h-8 items-center rounded-12 border border-line bg-paper px-3 text-[11px] font-bold text-ink hover:bg-canvas">Export CSV</a>
      ) : undefined} />
      <StatGrid>
        {payments ? (
          <>
            <StatCard label="Received" value={pkr(totals.received)} note={`${num(totals.count)} payments`} />
            <StatCard label="Refunded since" value={pkr(totals.refunded)} note="From these payments" tone="coral" />
            <StatCard label="Net collected" value={pkr(totals.received - totals.refunded)} note="Received less refunds" tone="blue" />
            <StatCard label="Students" value={num(totals.students)} note="With a payment" tone="amber" />
          </>
        ) : (
          <>
            <StatCard label="Billed" value={pkr(totals.billed)} note={`${num(totals.count)} invoices`} />
            <StatCard label="Paid" value={pkr(totals.paid)} note={f.basis === "balance" ? `By ${date(f.asOf)}` : "To date"} tone="blue" />
            <StatCard label="Still owed" value={pkr(totals.balance)} note={`${num(totals.students)} students in this list`} tone="amber" />
            <StatCard label="Overdue" value={pkr(totals.overdue)} note={f.basis === "balance" ? `Past due on ${date(f.asOf)}` : "Past due today"} tone="coral" />
          </>
        )}
      </StatGrid>
      <Card className="mt-6 p-5">
        <CardHeader title={payments ? "Payments" : f.basis === "balance" ? `Balances on ${date(f.asOf)}` : "Invoices"} subtitle={f.range.error ? undefined : f.basis === "balance" ? "End of day balances" : `${basis}: ${rangeText(f.range)}`} />
        <FilterBar path={PATH} params={params} filter={f.range} rangeLabel="Date range" total={totals.count} noun={payments ? ["payment", "payments"] : ["invoice", "invoices"]} note={explain}
          search={{ value: f.q, label: "Student", placeholder: "Name, admission no. or invoice" }}
          chips={[
            f.basis !== "due" && { label: `Dates: ${basis}`, keys: ["basis"] },
            f.q && { label: `“${f.q}”`, keys: ["q"] },
            f.status && { label: label(FEE_STATUSES, f.status)!, keys: ["status"] },
            classLabel && { label: classLabel, keys: ["class", "section"] },
            sectionLabel && { label: `Section ${sectionLabel}`, keys: ["section"] },
            f.range.year && { label: f.range.year.name, keys: ["year"] },
            f.basis === "balance" ? f.range.range.key !== "all" && { label: `Balance on ${date(f.asOf)}`, keys: ["range", "from", "to"] } : rangeChip(f.range, basis),
          ]}>
          <FilterSelect label="Dates refer to" name="basis" value={f.basis} options={FEE_BASES} width="w-[190px]" />
          <FilterSelect label="Status" name="status" value={f.status} options={[["", "Any status"], ...FEE_STATUSES]} width="w-[190px]" />
          <FilterSelect label="Class" name="class" value={f.classId} options={[["", "All classes"], ...classes.map((c) => [c.id, c.name] as const)]} />
          <FilterSelect label="Section" name="section" value={f.sectionId} options={[["", "All sections"], ...sections.filter((s) => !f.classId || s.class_id === f.classId).map((s) => [s.id, s.label] as const)]} />
          <FilterSelect label="Academic year" name="year" value={f.range.year?.id} options={yearOptions(f.range.years)} />
        </FilterBar>
        {f.basis === "balance" && !f.range.error && logStart && f.asOf < logStart && (
          <div className="mt-3"><Notice tone="amber">Changes to invoice amounts were first logged on {date(logStart)}. For earlier days, payments are exact, but an invoice whose amount, concession or late fee was edited before then shows the edited figure.</Notice></div>
        )}
        <div className="mt-4">
          <DataTable rows={rows} rowKey={(r) => r.id} columns={columns} caption="Fee records" empty={f.range.error ? "Fix the date range to see records." : payments ? "No payments match these filters." : "No invoices match these filters."} />
        </div>
        <Pager page={page} pageSize={pageSize} total={totals.count} params={params} path={PATH} />
      </Card>
    </>
  );
}
