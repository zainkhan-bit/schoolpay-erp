import { describe, expect, it } from "vitest";
import { monthDays, termOf } from "./fee-periods";

const year = (terms: string, starts_on = "2026-08-01", ends_on = "2027-07-31") => ({ id: 1, starts_on, ends_on, terms });
const months = ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07"];

describe("terms of a year", () => {
  it.each([["Two terms", "111111222222"], ["Three terms", "111122223333"], ["Four quarters", "111222333444"]])("%s share the months evenly", (terms, expected) => {
    expect(months.map((m) => termOf(year(terms), m).term).join("")).toBe(expected);
  });
  it("cover the whole year without a gap or an overlap", () => {
    for (const terms of ["Two terms", "Three terms", "Four quarters"]) for (const y of [year(terms), year(terms, "2026-09-18", "2027-09-18"), year(terms, "2026-04-01", "2027-02-28")]) {
      const seen = [...new Map(Array.from({ length: 12 }, (_, i) => { const n = Number(y.starts_on.slice(5, 7)) - 1 + i; return `${2026 + Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`; }).filter((m) => `${m}-01` <= y.ends_on).map((m) => termOf(y, m)).map((t) => [t.term, t])).values()];
      expect(seen[0].from).toBe(y.starts_on);
      expect(seen.at(-1)!.to).toBe(y.ends_on);
      for (let i = 1; i < seen.length; i++) expect(Date.parse(seen[i].from) - Date.parse(seen[i - 1].to)).toBe(86_400_000);
    }
  });
  it("months outside the year belong to its first or last term", () => {
    expect([termOf(year("Three terms"), "2026-07").term, termOf(year("Three terms"), "2027-08").term]).toEqual([1, 3]);
  });
});
it("a month knows its last day", () => {
  expect([monthDays("2027-02").to, monthDays("2028-02").to, monthDays("2026-12").to]).toEqual(["2027-02-28", "2028-02-29", "2026-12-31"]);
});
