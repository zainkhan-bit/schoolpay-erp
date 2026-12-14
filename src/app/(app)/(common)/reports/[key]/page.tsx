import { permittedReportFilters } from "@/lib/report-access";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Select } from "@/components/ui/form";
import { PrintButton } from "@/components/ui/print-button";
import { requireUser } from "@/lib/auth";
import { date } from "@/lib/format";
import { listClasses } from "@/lib/queries/students";
import { parseFilters, reportFor } from "@/lib/reports";

export async function generateMetadata({ params }: PageProps<"/reports/[key]">): Promise<Metadata> {
  return { title: `${reportFor((await params).key)?.title ?? "Report"} · School Pay` };
}

export default async function ReportPage({ params, searchParams }: PageProps<"/reports/[key]">) {
  const user = await requireUser();
  const def = reportFor((await params).key);
  if (!def || !user.schoolId || !def.roles.includes(user.role)) notFound();
  const sp = await searchParams;
  const f = await permittedReportFilters(user, parseFilters(sp));
  if (!f) notFound();
  const [res, classes] = await Promise.all([def.run(user.schoolId, f), def.classFilter ? listClasses(user.schoolId) : Promise.resolve([])]);
  const qs = new URLSearchParams({ from: f.from, to: f.to, ...(f.classId ? { class: String(f.classId) } : {}) });
  return (
    <>
      <div className="no-print">
        <PageHeader title={def.title} subtitle={`${def.detail} · ${date(f.from)} – ${date(f.to)}`} actions={<><ButtonLink href={`/reports/${def.key}/pdf?${qs}`} size="sm">Download PDF</ButtonLink><ButtonLink href={`/reports/${def.key}/export?${qs}`} variant="secondary" size="sm">Export CSV</ButtonLink><PrintButton>Print</PrintButton></>} />
        <Card className="mb-6 p-5">
          <form className="flex flex-wrap items-end gap-3">
            <FormField label="From" name="from"><Input id="from" name="from" type="date" defaultValue={f.from} /></FormField>
            <FormField label="To" name="to"><Input id="to" name="to" type="date" defaultValue={f.to} /></FormField>
            {def.classFilter && <FormField label="Class" name="class"><Select id="class" name="class" defaultValue={f.classId ?? ""}><option value="">All classes</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></FormField>}
            <button className="h-[42px] rounded-12 bg-brand px-4 text-[12px] font-bold text-paper">Run report</button>
          </form>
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
          {!res.rows.length && <p className="py-10 text-center text-[12px] text-muted">No data for these filters.</p>}
        </div>
      </Card>
    </>
  );
}
