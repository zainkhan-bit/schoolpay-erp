import { describe, expect, it } from "vitest";
import { audiencesFor, monthGrid, monthKey, parseMonth, rolesFor, standardDates } from "../calendar-core";

describe("academic calendar", () => {
  it("builds Monday-first weeks that cover the month", () => {
    const g = monthGrid(2026, 12);
    expect(g[0][0]).toEqual({ day: "2026-11-30", inMonth: false });
    expect(g.flat().filter((d) => d.inMonth)).toHaveLength(31);
    expect(g.every((w) => w.length === 7)).toBe(true);
    expect(g.at(-1)!.at(-1)!.day).toBe("2027-01-03");
  });
  it("parses and moves between months", () => {
    expect(parseMonth("2026-02", "2026-12-05")).toEqual({ year: 2026, month: 2 });
    expect(parseMonth("bad", "2026-12-05")).toEqual({ year: 2026, month: 12 });
    expect(monthKey(2026, 12, 1)).toBe("2027-01");
    expect(monthKey(2026, 1, -1)).toBe("2025-12");
  });
  it("shows each role only its audiences", () => {
    expect(audiencesFor("teacher")).toContain("teachers");
    expect(audiencesFor("parent")).not.toContain("staff");
    expect(audiencesFor("accountant")).not.toContain("teachers");
    expect(rolesFor("teachers")).toEqual(["school_admin", "teacher"]);
  });
  it("lists standard dates inside the academic year", () => {
    const d = standardDates("2026-04-01", "2027-03-31", "2026–27");
    expect(d[0]).toMatchObject({ kind: "term", day: "2026-04-01" });
    expect(d.map((x) => x.day)).toContain("2026-08-14");
    expect(d.map((x) => x.day)).toContain("2027-03-23");
    expect(d.map((x) => x.day)).not.toContain("2026-03-23");
  });
});
