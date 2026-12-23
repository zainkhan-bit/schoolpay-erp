/** Which month, term and year a fee is billed for. Pure date arithmetic on "YYYY-MM-DD" and "YYYY-MM". */
export type SchoolYear = { id: number; starts_on: string; ends_on: string; terms: string };
export const FEE_KINDS = ["monthly", "termly", "yearly", "once", "transport"] as const;
export type FeeKind = (typeof FEE_KINDS)[number];

const month = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
const monthStart = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}-01`;
const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export const termCount = (terms: string) => (/^two/i.test(terms) ? 2 : /^four/i.test(terms) ? 4 : 3);

/** First and last day of a "YYYY-MM" month. */
export const monthDays = (billing: string) => ({ from: `${billing}-01`, to: dayBefore(monthStart(month(`${billing}-01`) + 1)) });

/** The term of the year a month belongs to: the year's months shared evenly between its terms. */
export function termOf(year: SchoolYear, billing: string) {
  const first = month(year.starts_on), count = termCount(year.terms), months = Math.max(count, Math.min(12, month(year.ends_on) - first + 1));
  const at = Math.min(months - 1, Math.max(0, month(`${billing}-01`) - first));
  const term = Math.floor((at * count) / months) + 1;
  const start = (t: number) => first + Math.ceil(((t - 1) * months) / count);
  return { term, from: term === 1 ? year.starts_on : monthStart(start(term)), to: term === count ? year.ends_on : dayBefore(monthStart(start(term + 1))) };
}
