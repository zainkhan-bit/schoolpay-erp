import Link from "next/link";

/** Prev / next pager that keeps the other search params. */
export function Pager({ page, pageSize, total, params, path }: { page: number; pageSize: number; total: number; params: Record<string, string | number | undefined>; path: string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number) => {
    const sp = new URLSearchParams(Object.entries({ ...params, page: p }).filter(([, v]) => v).map(([k, v]) => [k, String(v)]));
    return `${path}?${sp}`;
  };
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="mt-4 flex items-center justify-between text-[11px] text-muted">
      <span>
        Showing {from}–{to} of {total.toLocaleString()}
      </span>
      <span className="flex gap-2">
        {page > 1 ? <Link href={href(page - 1)} className="rounded-12 border border-line px-3 py-[6px] font-bold text-ink hover:border-brand">← Previous</Link> : null}
        {page < pages ? <Link href={href(page + 1)} className="rounded-12 border border-line px-3 py-[6px] font-bold text-ink hover:border-brand">Next →</Link> : null}
      </span>
    </div>
  );
}
