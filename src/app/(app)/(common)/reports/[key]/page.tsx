import { permittedReportFilters } from "@/lib/report-access";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FilterBar, filterHref, FilterSelect, rangeChip, rangeParams, rangeText, yearOptions } from "@/components/ui/filter-bar";
import { PrintButton } from "@/components/ui/print-button";
import { requireUser } from "@/lib/auth";
import { listClasses } from "@/lib/queries/students";
import { readReportFilters, reportFor, type ReportResult } from "@/lib/reports";

export async function generateMetadata({ params }: PageProps<"/reports/[key]">): Promise<Metadata> {
  return { title: `${reportFor((await params).key)?.title ?? "Report"} · School Pay` };
}

export default async function ReportPage({ params, searchParams }: PageProps<"/reports/[key]">) {
  const user = await requireUser();
  const def = reportFor((await params).key);
  if (!def || !user.schoolId || !def.roles.includes(user.role)) notFound();
  const sp = await searchParams;
  const { filters, range } = await readReportFilters(user.schoolId, sp);
  const f = await permittedReportFilters(user, filters);
  if (!f) notFound();
  const [res, classes] = await Promise.all([range.error ? { columns: [], rows: [], summary: [] } as ReportResult : def.run(user.schoolId, f), def.classFilter ? listClasses(user.schoolId) : Promise.resolve([])]);
  const path = `/reports/${def.key}`;
  const query = { class: def.classFilter ? f.classId : undefined, ...rangeParams(range, "this_month") };
  return (
    <>
      <div className="no-print">
        <PageHeader title={def.title} subtitle={`${def.detail} · ${range.error ? "Check the dates" : rangeText(range)}`} actions={range.error ? undefined : <><ButtonLink href={filterHref(`${path}/pdf`, query)} size="sm">Download PDF</ButtonLink><ButtonLink href={filterHref(`${path}/export`, query)} variant="secondary" size="sm">Export CSV</ButtonLink><PrintButton>Print</PrintButton></>} />
        <Card className="mb-6 p-5">
          <CardHeader title="Filters" subtitle={`Dates refer to: ${def.dates}`} />
          <FilterBar path={path} params={query} filter={range} total={res.rows.length} noun={["row", "rows"]}
            chips={[
              def.classFilter && f.classId && { label: classes.find((c) => c.id === f.classId)?.name ?? "Class", keys: ["class"] },
              range.year && { label: range.year.name, keys: ["year"] },
              rangeChip(range, "Dates"),
            ]}>
            {def.classFilter && <FilterSelect label="Class" name="class" value={f.classId} options={[["", "All classes"], ...classes.map((c) => [c.id, c.name] as const)]} />}
            <FilterSelect label="Academic year" name="year" value={range.year?.id} options={yearOptions(range.years)} />
          </FilterBar>
        </Card>
      </div>
      <div className="mb-6 grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {res.summary.map(([k, v]) => <div key={k} className="rounded-16 border border-line bg-paper px-4 py-3 shadow-card"><p className="text-[11px] font-bold text-muted">{k}</p><p className="mt-1 text-[18px] font-bold text-ink">{v}</p></div>)}
      </div>
      <Card className="p-5">
        <CardHeader title={def.title} subtitle={`${res.rows.length} rows`} />
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[12px]">
            <thead><tr className="bg-canvas text-[10px] font-bold text-muted uppercase">{res.columns.map((c, i) => <th key={c} className={`px-3 py-[10px] ${i ? "text-right" : ""}`}>{c}</th>)}</tr></thead>
            <tbody>{res.rows.map((r, i) => <tr key={i} className="border-b border-line last:border-0">{r.map((v, j) => <td key={j} className={`px-3 py-2 ${j ? "text-right" : "font-bold text-ink"}`}>{typeof v === "number" ? v.toLocaleString("en-PK", { maximumFractionDigits: 1 }) : v ?? "—"}</td>)}</tr>)}</tbody>
          </table>
          {!res.rows.length && <p className="py-10 text-center text-[12px] text-muted">{range.error ? "Fix the date range to run the report." : "No data for these filters."}</p>}
        </div>
      </Card>
    </>
  );
}
