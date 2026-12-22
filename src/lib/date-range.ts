/** Date range presets shared by every filter bar. Pure calendar arithmetic on YYYY-MM-DD strings, so it is unit tested. */

export const RANGE_PRESETS = [
  ["today", "Today"], ["this_week", "This week"], ["last_week", "Last week"], ["this_month", "This month"], ["last_month", "Last month"],
  ["this_year", "This year"], ["last_year", "Last year"], ["all", "All time"], ["custom", "Custom range"],
] as const;
export type RangeKey = (typeof RANGE_PRESETS)[number][0];

/** Inclusive on both ends; null means no limit. `error` is set when a custom range can't be used. */
export type DateRange = { key: RangeKey; label: string; from: string | null; to: string | null; error?: string };

/** Weeks start on Monday, like the school calendar and the timetable (0 = Sunday). */
export const WEEK_STARTS_ON = 1;

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => {
  const x = new Date(Date.UTC(y, m, d));
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
};
const parts = (s: string) => s.split("-").map(Number) as [number, number, number];

export function addDays(day: string, n: number) {
  const [y, m, d] = parts(day);
  return iso(y, m - 1, d + n);
}

/** A real calendar date between 1900 and 2199 (31 February is refused). */
export function isDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = parts(v);
  return iso(y, m - 1, d) === v;
}

export function presetDates(key: RangeKey, today: string, weekStartsOn = WEEK_STARTS_ON): { from: string | null; to: string | null } {
  const [y, m, d] = parts(today);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const weekStart = addDays(today, -((weekday - weekStartsOn + 7) % 7));
  switch (key) {
    case "today": return { from: today, to: today };
    case "this_week": return { from: weekStart, to: addDays(weekStart, 6) };
    case "last_week": return { from: addDays(weekStart, -7), to: addDays(weekStart, -1) };
    case "this_month": return { from: iso(y, m - 1, 1), to: iso(y, m, 0) };
    case "last_month": return { from: iso(y, m - 2, 1), to: iso(y, m - 1, 0) };
    case "this_year": return { from: `${y}-01-01`, to: `${y}-12-31` };
    case "last_year": return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
    default: return { from: null, to: null };
  }
}

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

/** Read ?range=&from=&to=. A link with only from/to counts as a custom range. */
export function resolveRange(sp: Params, today: string, fallback: RangeKey = "all"): DateRange {
  const from = one(sp.from), to = one(sp.to), asked = one(sp.range);
  const key = RANGE_PRESETS.find(([k]) => k === asked)?.[0] ?? (!asked && (from || to) ? "custom" : fallback);
  const label = RANGE_PRESETS.find(([k]) => k === key)![1];
  if (key !== "custom") return { key, label, ...presetDates(key, today) };
  const bad = (error: string): DateRange => ({ key, label, from: isDate(from) ? from : null, to: isDate(to) ? to : null, error });
  if (!from || !to) return bad("Choose both a From and a To date.");
  if (!isDate(from) || !isDate(to)) return bad("Enter real calendar dates.");
  if (from > to) return bad("The From date must be on or before the To date.");
  return { key, label, from, to };
}

/** Overlap of two ranges; `empty` when they don't meet. */
export function intersect(a: { from: string | null; to: string | null }, b: { from: string | null; to: string | null } | null) {
  if (!b) return { from: a.from, to: a.to, empty: false };
  const from = a.from && b.from ? (a.from > b.from ? a.from : b.from) : (a.from ?? b.from);
  const to = a.to && b.to ? (a.to < b.to ? a.to : b.to) : (a.to ?? b.to);
  return { from, to, empty: Boolean(from && to && from > to) };
}
