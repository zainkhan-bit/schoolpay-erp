import Link from "next/link";
import type { ReactNode } from "react";
import { PrintButton } from "@/components/ui/print-button";
import type { SchoolHead } from "@/lib/queries/print";

/** Screen-only bar above a bulk print: what is being printed, how many pages, paging for big batches, and Print. */
export function PrintToolbar({ title, note, parts, children }: { title: string; note?: string; parts?: { href: string; label: string; current: boolean }[]; children?: ReactNode }) {
  return (
    <div className="no-print mx-auto mb-6 max-w-[297mm] rounded-16 border border-line bg-paper p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/print" className="text-[12px] font-bold text-brand hover:underline">← Bulk printing</Link>
          <h1 className="mt-1 text-[20px] font-bold text-ink">{title}</h1>
          {note && <p className="text-[12px] text-muted">{note}</p>}
        </div>
        <div className="flex items-center gap-2">{children}<PrintButton>Print</PrintButton></div>
      </div>
      {parts && parts.length > 1 && (
        <nav aria-label="Print batches" className="mt-3 flex flex-wrap gap-2 text-[12px]">
          {parts.map((p) => (
            <Link key={p.href} href={p.href} aria-current={p.current ? "page" : undefined}
              className={`rounded-full border px-3 py-1 font-bold ${p.current ? "border-brand bg-brand text-paper" : "border-line text-muted hover:text-brand"}`}>{p.label}</Link>
          ))}
        </nav>
      )}
      <p className="mt-2 text-[11px] text-muted">Tip: in the print dialog choose A4, scale 100% and turn off headers and footers.</p>
    </div>
  );
}

export function SchoolBanner({ head, title, right }: { head: SchoolHead; title: string; right?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b-2 pb-2" style={{ borderColor: head.color ?? "var(--color-brand)" }}>
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {head.logo && <img src={head.logo} alt="" className="h-10 w-10 object-contain" />}
        <div>
          <p className="text-[15px] font-bold" style={{ color: head.color ?? "var(--color-brand)" }}>{head.name}</p>
          <p className="text-[9px] text-[#555]">{[head.address, head.phone].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      <div className="text-right"><p className="text-[12px] font-bold uppercase tracking-wide">{title}</p>{right}</div>
    </div>
  );
}

/** Split a big run into batches the browser can print comfortably. */
export function batches(total: number, size: number, current: number, href: (page: number) => string) {
  const n = Math.max(1, Math.ceil(total / size));
  return Array.from({ length: n }, (_, i) => ({ href: href(i + 1), label: n === 1 ? "All" : `${i * size + 1}–${Math.min(total, (i + 1) * size)}`, current: i + 1 === current }));
}
