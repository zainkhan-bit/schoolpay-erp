import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Meter } from "@/components/ui/bars";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/form";
import { ActionList } from "@/components/ui/list";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { requireSchoolUser } from "@/lib/auth";
import { num, pct } from "@/lib/format";
import { getLibraryStats, listBooks } from "@/lib/queries/library";
import { FilterForm } from "@/components/ui/filter-form";

export const metadata: Metadata = { title: "Catalog · School Pay" };
const str = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);

export default async function CatalogPage({ searchParams }: PageProps<"/library/catalog">) {
  const user = await requireSchoolUser(["librarian", "school_admin"]);
  const sp = await searchParams;
  const f = { q: str(sp.q), category: str(sp.category) };
  const [k, books, all] = await Promise.all([getLibraryStats(user.schoolId), listBooks(user.schoolId, f), listBooks(user.schoolId)]);
  const cats = [...new Set(all.map((b) => b.category))].sort();
  const share = (fn: (b: (typeof all)[number]) => boolean) => (all.length ? (all.filter(fn).length / all.length) * 100 : 0);
  const popular = [...all].sort((a, b) => b.loans - a.loans).slice(0, 3);
  return (
    <>
      <PageHeader title="Catalog" subtitle="Titles, copies and shelf locations" actions={<ButtonLink href="/library/catalog/new" size="sm">Add catalog item</ButtonLink>} />
      <StatGrid>
        <StatCard label="Copies" value={num(k.copies)} note={`${(k.copies / Math.max(1, k.titles)).toFixed(1)} copies per title`} />
        <StatCard label="Available" value={num(k.available)} note={`${pct(k.available, k.copies)} inventory`} tone="blue" />
        <StatCard label="Low stock" value={num(k.low)} note="One copy or fewer on shelf" tone="amber" />
        <StatCard label="Popular titles" value={popular[0]?.loans ?? 0} note={popular[0]?.title ?? "—"} tone="coral" />
      </StatGrid>
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="p-5">
          <CardHeader title="Catalog records" subtitle={`${books.length} titles`} />
          <FilterForm action="/library/catalog" className="mt-4 flex flex-wrap gap-2">
            <Input name="q" defaultValue={f.q} placeholder="Title, author, ISBN or shelf" aria-label="Search catalog" className="w-64" />
            <Select name="category" defaultValue={f.category ?? ""} aria-label="Category" className="w-44"><option value="">All categories</option>{cats.map((c) => <option key={c}>{c}</option>)}</Select>
            <button className="h-[42px] rounded-12 border border-line px-4 text-[12px] font-bold">Filter</button>
          </FilterForm>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-[12px]">
              <thead><tr className="bg-canvas text-[10px] font-bold text-muted uppercase"><th className="rounded-l-12 px-4 py-[10px]">Title</th><th>Author</th><th>Shelf</th><th className="rounded-r-12">Availability</th></tr></thead>
              <tbody>
                {books.map((b) => (
                  <tr key={b.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-3"><Link href={`/library/catalog/${b.id}`} className="font-bold text-ink hover:text-brand">{b.title}</Link><br /><span className="text-muted">{b.category}{b.isbn && ` · ${b.isbn}`}</span></td>
                    <td className="text-muted">{b.author}</td><td className="text-muted">{b.shelf || "—"}</td>
                    <td>{b.available === 0 ? <Badge tone="coral">0 / {b.copies}</Badge> : b.available <= 1 ? <Badge tone="amber">{b.available} / {b.copies}</Badge> : <Badge>{b.available} / {b.copies}</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!books.length && <p className="py-10 text-center text-[12px] text-muted">No titles match.</p>}
          </div>
        </Card>
        <div className="space-y-6">
          <Card className="p-5">
            <CardHeader title="Catalog quality" subtitle="Items requiring review" />
            <ul className="mt-4 space-y-4">
              {[["ISBN coverage", share((b) => !!b.isbn)], ["Shelf location", share((b) => !!b.shelf)], ["Author recorded", share((b) => b.author.length > 1)]].map(([l, v]) => (
                <li key={l as string} className="text-[12px]"><div className="mb-1 flex justify-between"><span className="font-bold text-ink">{l}</span><span className="text-muted">{(v as number).toFixed(1)}%</span></div><Meter value={v as number} /></li>
              ))}
            </ul>
          </Card>
          <Card className="p-5">
            <CardHeader title="Activity & controls" />
            <ActionList items={[{ label: "Add record", href: "/library/catalog/new" }, { label: "Issue & return", href: "/library/issue" }, { label: "Export report (CSV)", href: "/library/catalog/export" }, { label: "Send overdue reminders", href: "/library" }]} />
          </Card>
        </div>
      </div>
    </>
  );
}
