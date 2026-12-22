import { describe, expect, it } from "vitest";
import { assignmentDays, overlaps, planLessons, type CoverRow, type LessonSlot } from "./assignments-core";

// Monday 4 to Sunday 10 January 2027
const slot = (slot_id: number, dow: number, period: number, teacher_id: number | null, section = "1A"): LessonSlot => ({ slot_id, section_id: section === "1A" ? 1 : 2, section, subject: "English", dow, period, starts_at: "08:00", teacher_id, teacher: teacher_id ? `T${teacher_id}` : null });
const cover = (slot_id: number, on_date: string, period: number, cover_id: number, section = "1A"): CoverRow => ({ slot_id, section, period, on_date, cover_id, cover: `T${cover_id}` });
const plan = (o: Partial<Parameters<typeof planLessons>[0]>) => planLessons({ employeeId: 9, days: ["2027-01-04"], targets: [], own: [], covers: [], away: new Map(), ...o });

describe("assignment days", () => {
  it("leaves out Sundays and holidays", () => {
    expect(assignmentDays("2027-01-08", "2027-01-12", null, new Set(["2027-01-11"]))).toEqual(["2027-01-08", "2027-01-09", "2027-01-12"]);
  });
  it("repeats on the chosen weekdays, first and last day included", () => {
    expect(assignmentDays("2027-01-04", "2027-01-18", [1], new Set())).toEqual(["2027-01-04", "2027-01-11", "2027-01-18"]);
    expect(assignmentDays("2027-01-10", "2027-01-10", null, new Set())).toEqual([]);
  });
});

describe("lessons and clashes", () => {
  it("takes the day's lessons in order, and none that the teacher already has", () => {
    const r = plan({ targets: [slot(2, 1, 2, 5), slot(1, 1, 1, 4), slot(3, 1, 3, 9), slot(4, 2, 1, 4)] });
    expect(r.lessons.map((l) => l.period)).toEqual([1, 2]);
    expect(r.clashes).toEqual([]);
  });
  it("names the teacher's own lesson in that period", () => {
    const r = plan({ targets: [slot(1, 1, 1, 4)], own: [slot(7, 1, 1, 9, "2B")] });
    expect(r).toEqual({ lessons: [], clashes: [{ date: "2027-01-04", period: 1, section: "1A", existing: "teaches 2B English" }] });
  });
  it("frees the period when someone else covers the teacher's own lesson that day", () => {
    const r = plan({ days: ["2027-01-04", "2027-01-11"], targets: [slot(1, 1, 1, 4)], own: [slot(7, 1, 1, 9, "2B")], covers: [cover(7, "2027-01-04", 1, 3, "2B")] });
    expect(r.lessons.map((l) => l.date)).toEqual(["2027-01-04"]);
    expect(r.clashes.map((c) => c.date)).toEqual(["2027-01-11"]);
  });
  it("finds other cover, lessons already covered, and days away", () => {
    expect(plan({ targets: [slot(1, 1, 1, 4)], covers: [cover(8, "2027-01-04", 1, 9, "2B")] }).clashes[0].existing).toBe("covers 2B");
    expect(plan({ targets: [slot(1, 1, 1, 4)], covers: [cover(1, "2027-01-04", 1, 3)] }).clashes[0].existing).toBe("already covered by T3");
    expect(plan({ targets: [slot(1, 1, 1, 4)], away: new Map([["2027-01-04", "on approved leave"]]) }).clashes[0].existing).toBe("on approved leave");
  });
  it("can't be in two sections of a class at once", () => {
    const r = plan({ targets: [slot(1, 1, 1, 4), slot(2, 1, 1, 5, "1B")] });
    expect(r.lessons.map((l) => l.section)).toEqual(["1A"]);
    expect(r.clashes[0]).toMatchObject({ section: "1B", existing: "would be in 1A at the same time" });
  });
});

it("knows when two date ranges meet, with open ends", () => {
  const r = (starts_on: string, ends_on: string | null) => ({ starts_on, ends_on });
  expect(overlaps(r("2027-01-01", "2027-01-05"), r("2027-01-05", null))).toBe(true);
  expect(overlaps(r("2027-01-01", "2027-01-05"), r("2027-01-06", null))).toBe(false);
});
