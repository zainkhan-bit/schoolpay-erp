import Link from "next/link";
import type { ReactNode } from "react";
import { Card, CardHeader } from "@/components/ui/card";
import { plain, type Say } from "@/lib/family-language";
import { StatCard } from "@/components/ui/stat";

export type FamilyStat = { label: string; value: ReactNode; note?: ReactNode; tone?: "brand" | "amber" | "coral" | "blue" };

/** Figma 39–47 family layout: four stat cards, a records card, and a side column with updates and quick access. */
export function FamilyPage({ stats, title, subtitle, table, updatesTitle, updates, quick, children, t = plain }: {
  t?: Say;
  stats: FamilyStat[];
  title: string; subtitle?: string; table: ReactNode;
  updatesTitle?: string; updates: ReactNode[];
  quick: { label: string; note: string; href: string }[];
  children?: ReactNode;
}) {
  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">{stats.map((s) => <StatCard key={s.label} {...s} />)}</div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          <Card className="p-6"><CardHeader title={title} subtitle={subtitle ?? t("Verified school records")} /><div className="mt-4">{table}</div></Card>
          {children}
        </div>
        <div className="space-y-6">
          <Card className="p-6">
            <CardHeader title={updatesTitle ?? t("Updates selected for you")} />
            <ol className="mt-4 space-y-3">
              {updates.length === 0 && <li className="text-[12px] text-muted">{t("Nothing new.")}</li>}
              {updates.map((u, i) => <li key={i} className="flex gap-3 text-[13px]"><span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-mint text-[11px] font-bold text-brand">{i + 1}</span><span className="text-ink">{u}</span></li>)}
            </ol>
          </Card>
          <Card className="p-6">
            <CardHeader title={t("Quick access")} subtitle={t("Common actions")} />
            <ul className="mt-4 grid grid-cols-2 gap-3">
              {quick.map((q) => <li key={q.label}><Link href={q.href} className="block rounded-12 border border-line p-3 hover:border-brand"><span className="block text-[13px] font-bold text-ink">{q.label}</span><span className="text-[11px] text-muted">{q.note}</span></Link></li>)}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}

export function ChildSwitcher({ kids, current, base, t = plain }: { t?: Say; kids: { id: number; full_name: string; class_label: string }[]; current: number; base: string }) {
  if (kids.length < 2) return null;
  return (
    <nav aria-label={t("Choose child")} className="mb-4 flex flex-wrap gap-2">
      {kids.map((c) => <Link key={c.id} href={`${base}?child=${c.id}`} aria-current={c.id === current ? "page" : undefined} className={`inline-flex h-8 items-center rounded-full border px-3 text-[11px] font-bold ${c.id === current ? "border-brand bg-brand text-paper" : "border-line bg-paper text-ink"}`}>{c.full_name.split(" ")[0]} · {c.class_label}</Link>)}
    </nav>
  );
}

export function SimpleTable({ head, rows, empty, t = plain }: { t?: Say; head: string[]; rows: ReactNode[][]; empty?: string }) {
  if (!rows.length) return <p className="text-[13px] text-muted">{empty ?? t("No records yet.")}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-[13px]">
        <thead><tr className="border-b border-line text-start text-[11px] uppercase text-muted">{head.map((h) => <th key={h} className="py-2 pe-3 font-bold">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-b border-line last:border-0">{r.map((c, j) => <td key={j} className="py-3 pe-3">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
