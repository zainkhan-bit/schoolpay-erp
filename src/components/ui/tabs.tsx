import Link from "next/link";

/** Link-based segmented tabs (keeps state in the URL). */
export function Tabs({ items, current }: { items: { label: string; href: string; value: string; count?: number }[]; current: string }) {
  return (
    <nav aria-label="Filters" className="flex flex-wrap gap-2">
      {items.map((t) => {
        const active = t.value === current;
        return (
          <Link
            key={t.value}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`inline-flex h-8 items-center gap-2 rounded-full border px-3 text-[11px] font-bold transition-colors ${
              active ? "border-brand bg-brand text-paper" : "border-line bg-paper text-ink hover:bg-canvas"
            }`}
          >
            {t.label}
            {t.count !== undefined && <span className={active ? "text-mint" : "text-muted"}>{t.count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
