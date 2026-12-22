import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { FilterBar, filterHref, FilterSelect, rangeChip, rangeParams, yearOptions } from "@/components/ui/filter-bar";
import { Pager } from "@/components/ui/pager";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { DataTable } from "@/components/ui/table";
import { requireSchoolUser } from "@/lib/auth";
import { date, num, pkr } from "@/lib/format";
import { listTransfers, readTransferFilter, TRANSFER_DATES, TRANSFER_STATUSES, TRANSFER_TYPES } from "@/lib/queries/transfers";
import { pageParam } from "@/lib/school-filters";

export const metadata: Metadata = { title: "Student transfers · School Pay" };
const PATH = "/admin/transfers";
const SHORT = { incoming: "Incoming", outgoing: "Outgoing", campus: "Between campuses" } as const;

export default async function TransfersPage({ searchParams }: PageProps<"/admin/transfers">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const { filter: f, classes, sections } = await readTransferFilter(user.schoolId, sp);
  const { rows, totals, page, pageSize } = await listTransfers(user.schoolId, f, { page: pageParam(sp) });
  const params = { q: f.q, type: f.type, status: f.status, class: f.classId, section: f.sectionId, basis: f.basis === "recorded" ? undefined : f.basis, ...rangeParams(f.range) };
  const basis = TRANSFER_DATES.find(([k]) => k === f.basis)![1];
  return (
    <>
      <PageHeader title="Student transfers" subtitle="Students who joined, left or moved between campuses" actions={totals.count > 0 ? (
        <a href={filterHref(`${PATH}/export`, params)} download className="inline-flex h-8 items-center rounded-12 border border-line bg-paper px-3 text-[11px] font-bold text-ink hover:bg-canvas">Export CSV</a>
      ) : undefined} />
      <StatGrid>
        <StatCard label="Incoming" value={num(totals.incoming)} note="From another school" />
        <StatCard label="Outgoing" value={num(totals.outgoing)} note="Left the school" tone="coral" />
        <StatCard label="Between campuses" value={num(totals.campus)} note="Same school" tone="blue" />
        <StatCard label="Pending" value={num(totals.pending)} note="Effective date still to come" tone="amber" />
      </StatGrid>
      <Card className="mt-6 p-5">
        <CardHeader title="Transfers" subtitle="To record a new one, open the student and choose Transfer" />
        <FilterBar path={PATH} params={params} filter={f.range} total={totals.count} noun={["transfer", "transfers"]}
          search={{ value: f.q, label: "Student", placeholder: "Name or admission no." }}
          note={<>The range uses the {f.basis === "recorded" ? "date the transfer was recorded, which is also when the request was made" : "effective date written on the transfer"}. SchoolPay applies a transfer as soon as it is recorded, so there is no approval to wait for. Pending means the effective date is still to come.</>}
          chips={[
            f.q && { label: `“${f.q}”`, keys: ["q"] },
            f.type && { label: SHORT[f.type], keys: ["type"] },
            f.status && { label: f.status === "pending" ? "Pending" : "Completed", keys: ["status"] },
            f.classId && { label: classes.find((c) => c.id === f.classId)!.name, keys: ["class", "section"] },
            f.sectionId && { label: `Section ${sections.find((x) => x.id === f.sectionId)!.label}`, keys: ["section"] },
            f.range.year && { label: f.range.year.name, keys: ["year"] },
            f.basis !== "recorded" && f.range.range.key === "all" && { label: `Dates: ${basis}`, keys: ["basis"] },
            rangeChip(f.range, basis),
          ]}>
          <FilterSelect label="Type" name="type" value={f.type} options={[["", "All types"], ...TRANSFER_TYPES]} width="w-[190px]" />
          <FilterSelect label="Status" name="status" value={f.status} options={[["", "Any status"], ...TRANSFER_STATUSES]} width="w-[190px]" />
          <FilterSelect label="Class" name="class" value={f.classId} options={[["", "All classes"], ...classes.map((c) => [c.id, c.name] as const)]} width="w-[130px]" />
          <FilterSelect label="Section" name="section" value={f.sectionId} options={[["", "All sections"], ...sections.filter((x) => !f.classId || x.class_id === f.classId).map((x) => [x.id, x.label] as const)]} width="w-[130px]" />
          <FilterSelect label="Academic year" name="year" value={f.range.year?.id} options={yearOptions(f.range.years)} />
          <FilterSelect label="Dates refer to" name="basis" value={f.basis} options={TRANSFER_DATES} />
        </FilterBar>
        <div className="mt-4">
          <DataTable rows={rows} rowKey={(r) => r.key} caption="Student transfers" empty={f.range.error ? "Fix the date range to see transfers." : "No transfers match these filters."} columns={[
            { key: "s", header: "Student", cell: (r) => <><Link href={`/admin/students/${r.student_id}`} className="font-bold text-ink hover:text-brand">{r.student}</Link><span className="block text-[11px] text-muted">{r.admission_no} · {r.class_label}</span></> },
            { key: "t", header: "Type", cell: (r) => <Badge tone={r.type === "incoming" ? "mint" : r.type === "outgoing" ? "coral" : "blue"}>{SHORT[r.type]}</Badge> },
            { key: "f", header: "From and to", cell: (r) => r.type === "outgoing" ? `Left ${r.from_place ?? "the school"}` : `${r.from_place ?? "—"} to ${r.to_place ?? "—"}` },
            { key: "r", header: "Recorded", cell: (r) => <>{date(r.recorded_on)}{r.recorded_by && <span className="block text-[11px] text-muted">{r.recorded_by}</span>}</> },
            { key: "e", header: "Effective", cell: (r) => date(r.effective_on) },
            { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.state} /> },
            { key: "w", header: "Reason", cell: (r) => <span className="line-clamp-2 max-w-[260px]" title={r.reason}>{r.reason}{r.dues ? ` · Dues ${pkr(r.dues)}` : ""}</span> },
          ]} />
        </div>
        <Pager page={page} pageSize={pageSize} total={totals.count} params={params} path={PATH} />
      </Card>
    </>
  );
}
