import Link from "next/link";
import type { ReactNode } from "react";
import type { AcademicYear, RangeFilter } from "@/lib/school-filters";
import { date, num } from "@/lib/format";
import { Button } from "./button";
import { FilterForm } from "./filter-form";
import { Input, Label, Notice, Select } from "./form";
import { RangeFields } from "./range-fields";

export type FilterChip = { label: string; /** parameters this filter uses; removing it clears them */ keys: string[] };
type Params = Record<string, string | number | undefined>;

/** Link to `path` with the given parameters, leaving out empty ones. */
export function filterHref(path: string, params: Params, without: string[] = []) {
  const qs = new URLSearchParams(Object.entries(params).filter(([k, v]) => v !== undefined && v !== "" && !without.includes(k)).map(([k, v]) => [k, String(v)]));
  return qs.size ? `${path}?${qs}` : path;
}

/** Labelled dropdown for a filter bar. */
export function FilterSelect({ label, name, value, options, width = "w-[150px]" }: {
  label: string; name: string; value?: string | number; options: readonly (readonly [string | number, string])[]; width?: string;
}) {
  return (
    <div>
      <Label htmlFor={name}>{label}</Label>
      <Select id={name} name={name} defaultValue={value ?? ""} data-applied={String(value ?? "")} className={width}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </Select>
    </div>
  );
}

export const yearOptions = (years: AcademicYear[], any = "Any year"): [string | number, string][] =>
  [["", any], ...years.map((y) => [y.id, y.is_current ? `${y.name} (current)` : y.name] as [number, string])];

/** Dates a range covers, e.g. "1 Nov 2026 to 30 Nov 2026". */
export const rangeText = (f: { from: string | null; to: string | null }) =>
  f.from && f.to ? (f.from === f.to ? date(f.from) : `${date(f.from)} to ${date(f.to)}`) : f.from ? `from ${date(f.from)}` : f.to ? `up to ${date(f.to)}` : "all dates";

export const rangeChip = (f: RangeFilter, basis: string): FilterChip | false => f.range.key !== "all" && {
  label: f.range.error ? `${basis}: ${f.range.label}` : `${basis}: ${f.range.key === "custom" ? "" : `${f.range.label}, `}${rangeText(f.range)}`, keys: ["range", "from", "to"],
};
/** URL parameters that reproduce a range. */
export const rangeParams = (f: RangeFilter, fallback = "all"): Params => ({
  range: f.range.key === fallback ? undefined : f.range.key,
  ...(f.range.key === "custom" ? { from: f.range.from ?? undefined, to: f.range.to ?? undefined } : {}),
  year: f.year?.id,
});

/**
 * Shared filter bar: search box, dropdowns and date range, then the filters in force with a way to drop each one or all
 * of them. Everything is a URL parameter, so filters apply on the server before paging and links can be shared.
 */
export function FilterBar({ path, search, filter, rangeLabel, children, chips, params, total, noun, note, clearHref = path }: {
  path: string; /** where "Clear all" goes, when that isn't the bare path */ clearHref?: string; search?: { value?: string; label: string; placeholder: string }; filter?: RangeFilter; rangeLabel?: string; children?: ReactNode;
  chips: (FilterChip | false | undefined | "" | 0)[]; params: Params; total: number; noun: [string, string]; note?: ReactNode;
}) {
  const active = chips.filter(Boolean) as FilterChip[];
  return (
    <>
      <FilterForm action={path} aria-label="Filters" className="mt-4 flex flex-wrap items-end gap-2">
        {search && (
          <div className="min-w-[200px] flex-1 sm:max-w-[320px]">
            <Label htmlFor="q">{search.label}</Label>
            <Input id="q" name="q" defaultValue={search.value} data-applied={search.value ?? ""} placeholder={search.placeholder} maxLength={80} />
          </div>
        )}
        {children}
        {filter && <RangeFields label={rangeLabel} value={filter.range.key} from={filter.range.from} to={filter.range.to} today={filter.today} invalid={Boolean(filter.range.error)} />}
        <Button type="submit" variant="secondary" className="h-[44px]">Apply</Button>
      </FilterForm>
      {note && <p className="mt-3 text-[11px] text-muted">{note}</p>}
      {filter?.error && <div className="mt-3"><Notice tone="coral">{filter.error}</Notice></div>}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]" aria-label="Active filters" role="group">
        <span className="text-muted" role="status">{num(total)} {total === 1 ? noun[0] : noun[1]}{active.length ? " for" : ""}</span>
        {active.map((c) => (
          <Link key={c.keys.join()} href={filterHref(path, params, [...c.keys, "page"])} scroll={false} replace className="inline-flex items-center gap-1 rounded-full bg-mint px-3 py-1 font-bold text-brand hover:bg-line" aria-label={`Remove filter ${c.label}`}>
            {c.label} <span aria-hidden>×</span>
          </Link>
        ))}
        {active.length > 0 && <Link href={clearHref} scroll={false} replace className="font-bold text-muted hover:text-brand">Clear all</Link>}
      </div>
    </>
  );
}
