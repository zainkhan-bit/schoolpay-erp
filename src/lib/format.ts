/** The clock on the wall of the schools. Pages show it, and src/lib/db.ts gives it to PostgreSQL, so "today" is the same day everywhere. */
export const TZ = "Asia/Karachi";

export function pkr(amount: number | null | undefined, opts: { compact?: boolean } = {}) {
  const n = Number(amount ?? 0);
  if (opts.compact) {
    if (Math.abs(n) >= 1_000_000) return `PKR ${(n / 1_000_000).toFixed(2)}M`;
    if (Math.abs(n) >= 1_000) return `PKR ${(n / 1_000).toFixed(0)}K`;
  }
  return `PKR ${Math.round(n).toLocaleString("en-PK")}`;
}

/** For receipts, checkout and reconciliation, where a rounded amount would be wrong: paisa are shown when there are any. */
export function pkrExact(amount: number | null | undefined) {
  const n = Math.round(Number(amount ?? 0) * 100) / 100;
  return `PKR ${n.toLocaleString("en-PK", Number.isInteger(n) ? {} : { minimumFractionDigits: 2 })}`;
}

export function num(n: number | null | undefined) {
  return Number(n ?? 0).toLocaleString("en-PK");
}

export function pct(part: number, whole: number, digits = 1) {
  if (!whole) return "0%";
  const v = (part / whole) * 100;
  return `${v.toFixed(v === 100 ? 0 : digits)}%`;
}

type D = Date | string | null | undefined;
const toDate = (d: D) => (d ? (d instanceof Date ? d : new Date(d)) : null);

/** 23 Nov 2026 */
export function date(d: D) {
  const x = toDate(d);
  return x ? x.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: TZ }) : "—";
}
/** 23 November */
export function dayMonth(d: D) {
  const x = toDate(d);
  return x ? x.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: TZ }) : "—";
}
/** Monday, 23 November 2026 */
export function longDate(d: D) {
  const x = toDate(d);
  return x
    ? x.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: TZ })
    : "—";
}
/** 09:18 AM */
export function time(d: D) {
  const x = toDate(d);
  return x ? x.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: TZ }) : "—";
}
export function dateTime(d: D) {
  return `${date(d)} · ${time(d)}`;
}
/** "5 min ago", "2 days ago" */
export function ago(d: D) {
  const x = toDate(d);
  if (!x) return "—";
  const s = Math.round((Date.now() - x.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const days = Math.floor(s / 86400);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
/** Today's date in school time as YYYY-MM-DD */
export function todayISO() {
  return new Date().toLocaleDateString("en-CA", { timeZone: TZ });
}
export function greeting() {
  const h = Number(new Date().toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: TZ }));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}
export function titleCase(s: string) {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
/** 24-hour clock, e.g. 09:30 */
export function hm(d: D) {
  const x = toDate(d);
  return x ? x.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TZ }) : "—";
}

/** Current time in ms. Server components render once per request, so this is stable for a render. */
export const nowMs = () => Date.now();
