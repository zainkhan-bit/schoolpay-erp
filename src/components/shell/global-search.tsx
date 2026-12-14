import { translate } from "@/lib/i18n";

export function GlobalSearch({ locale }: { locale?: string }) {
  const label = translate(locale, "Search");
  return (
    <details name="workspace-header-panel" className="relative">
      <summary aria-label={label} className="flex size-[44px] cursor-pointer list-none items-center justify-center rounded-12 border border-line bg-paper text-ink shadow-card hover:border-brand [&::-webkit-details-marker]:hidden">
        <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
      </summary>
      <form action="/search" role="search" data-global className="absolute start-0 z-40 mt-2 flex sm:start-auto sm:end-0 w-[min(300px,75vw)] items-center gap-2 rounded-16 border border-line bg-paper p-2 shadow-card">
        <input
          name="q"
          aria-label={label}
          placeholder={translate(locale, "Search students, staff, receipts…")}
          dir="auto"
          required
          className="min-w-0 flex-1 rounded-8 px-2 py-2 text-[12px] text-ink placeholder:text-muted"
        />
        <button className="rounded-8 bg-brand px-2 py-2 text-xs font-bold text-white">{label}</button>
      </form>
    </details>
  );
}
