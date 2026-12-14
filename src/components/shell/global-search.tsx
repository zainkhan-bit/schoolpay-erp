import { translate } from "@/lib/i18n";

export function GlobalSearch({ locale }: { locale?: string }) {
  return (
    <form action="/search" role="search" data-global className="hidden lg:block">
      <label className="flex h-[44px] w-[240px] items-center gap-2 rounded-12 border border-line bg-paper px-3 shadow-card focus-within:border-brand">
        <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-muted">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <span className="sr-only">{translate(locale, "Search")}</span>
        <input
          name="q"
          placeholder={translate(locale, "Search students, staff, receipts…")}
          dir="auto"
          className="w-full bg-transparent text-[12px] text-ink outline-none placeholder:text-muted"
        />
      </label>
    </form>
  );
}
