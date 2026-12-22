import { describe, expect, it } from "vitest";
import { intersect, isDate, presetDates, resolveRange } from "../date-range";

describe("presets use calendar periods", () => {
  it.each([
    // Tuesday
    ["today", "2026-12-22", "2026-12-22", "2026-12-22"],
    ["this_week", "2026-12-22", "2026-12-21", "2026-12-27"],
    ["last_week", "2026-12-22", "2026-12-14", "2026-12-20"],
    ["this_month", "2026-12-22", "2026-12-01", "2026-12-31"],
    ["last_month", "2026-12-22", "2026-11-01", "2026-11-30"],
    ["this_year", "2026-12-22", "2026-01-01", "2026-12-31"],
    ["last_year", "2026-12-22", "2025-01-01", "2025-12-31"],
    // week edges: Monday and Sunday
    ["this_week", "2026-12-21", "2026-12-21", "2026-12-27"],
    ["this_week", "2026-12-27", "2026-12-21", "2026-12-27"],
    // year boundary
    ["last_week", "2027-01-01", "2026-12-21", "2026-12-27"],
    ["this_week", "2027-01-01", "2026-12-28", "2027-01-03"],
    ["last_month", "2027-01-31", "2026-12-01", "2026-12-31"],
    ["last_year", "2027-01-01", "2026-01-01", "2026-12-31"],
    // short and leap months
    ["last_month", "2027-03-31", "2027-02-01", "2027-02-28"],
    ["last_month", "2028-03-30", "2028-02-01", "2028-02-29"],
  ] as const)("%s on %s", (key, today, from, to) => expect(presetDates(key, today)).toEqual({ from, to }));
  it("all time has no limits", () => expect(presetDates("all", "2026-12-22")).toEqual({ from: null, to: null }));
});

describe("custom ranges", () => {
  const today = "2026-12-22";
  it("accepts a single day and keeps the end date", () => expect(resolveRange({ range: "custom", from: "2026-11-30", to: "2026-11-30" }, today)).toMatchObject({ from: "2026-11-30", to: "2026-11-30" }));
  it("treats bare from/to links as custom", () => expect(resolveRange({ from: "2026-11-01", to: "2026-11-30" }, today).key).toBe("custom"));
  it.each([[{ range: "custom" }, /both/], [{ range: "custom", from: "2026-11-01" }, /both/], [{ range: "custom", from: "2026-02-31", to: "2026-03-01" }, /real/], [{ range: "custom", from: "2026-12-02", to: "2026-12-01" }, /on or before/]])(
    "rejects %o", (sp, msg) => expect(resolveRange(sp, today).error).toMatch(msg));
  it("falls back on an unknown preset and ignores leftover dates on a preset", () => {
    expect(resolveRange({ range: "nope" }, today).key).toBe("all");
    expect(resolveRange({ range: "last_month", from: "2020-01-01", to: "2020-01-02" }, today)).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
  });
  it("knows real dates", () => { expect(isDate("2028-02-29")).toBe(true); expect(isDate("2027-02-29")).toBe(false); expect(isDate("0001-01-01")).toBe(false); });
});

describe("combining with an academic year", () => {
  const year = { from: "2026-08-01", to: "2027-07-31" };
  it("narrows to the overlap", () => expect(intersect({ from: "2026-01-01", to: "2026-12-31" }, year)).toEqual({ from: "2026-08-01", to: "2026-12-31", empty: false }));
  it("uses the whole year for all time", () => expect(intersect({ from: null, to: null }, year)).toEqual({ ...year, empty: false }));
  it("reports no overlap", () => expect(intersect({ from: "2025-01-01", to: "2025-12-31" }, year).empty).toBe(true));
});
