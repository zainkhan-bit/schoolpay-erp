import { describe, expect, it } from "vitest";
import { autoAllocate, BOUNDS, DEFAULT_TIMETABLE, examDays, periodTimes, placeLessons, type Lesson } from "../planning-core";

describe("periodTimes", () => {
  it("lays out periods with the break after the configured period", () => {
    const t = periodTimes(DEFAULT_TIMETABLE);
    expect(t).toHaveLength(7);
    expect(t[0]).toEqual(["08:00", "08:40"]);
    expect(t[2]).toEqual(["09:20", "10:00"]);
    expect(t[3]).toEqual(["10:20", "11:00"]); // 20 minute break after period 3
    expect(t[6]).toEqual(["12:20", "13:00"]);
  });
});

describe("autoAllocate", () => {
  const subjects = [{ id: 1, difficulty: "heavy" as const }, { id: 2, difficulty: "medium" as const }, { id: 3, difficulty: "light" as const }];
  it("never goes outside each difficulty's bounds", () => {
    const plan = autoAllocate(subjects, 42);
    expect(plan[1]).toBe(BOUNDS.heavy[1]);
    expect(plan[2]).toBe(BOUNDS.medium[1]);
    expect(plan[3]).toBe(BOUNDS.light[1]);
  });
  it("shares a tight week by weight, heavy first", () => {
    const plan = autoAllocate(subjects, 13);
    expect(plan[1] + plan[2] + plan[3]).toBe(13);
    expect(plan[1]).toBeGreaterThan(plan[2]);
    expect(plan[2]).toBeGreaterThan(plan[3]);
    expect(plan[3]).toBe(BOUNDS.light[0]);
  });
  it("keeps minimums even when the week is smaller than them", () => {
    expect(autoAllocate(subjects, 5)).toEqual({ 1: 5, 2: 4, 3: 1 });
  });
});

describe("placeLessons", () => {
  const cfg = { days: 5, periods: 6, maxPerDay: 6 };
  const lessons: Lesson[] = [
    { subject_id: 1, teacher_id: 10, periods: 6, difficulty: "heavy" },
    { subject_id: 2, teacher_id: 11, periods: 4, difficulty: "medium" },
    { subject_id: 3, teacher_id: 12, periods: 2, difficulty: "light" },
  ];
  it("places every lesson without clashing with another section", () => {
    const busy = [{ teacher_id: 10, room: "", day: 1, period: 1 }, { teacher_id: null, room: "R1", day: 1, period: 2 }];
    const { grid, unplaced } = placeLessons(lessons, busy, "R1", cfg);
    expect(unplaced).toBe(0);
    expect(grid.size).toBe(12);
    expect(grid.get("1:1")?.teacher_id).not.toBe(10); // teacher 10 is busy elsewhere
    expect(grid.has("1:2")).toBe(false); // room R1 is booked elsewhere
  });
  it("keeps a subject to at most two periods a day and spreads it across the week", () => {
    const { grid } = placeLessons(lessons, [], "", cfg);
    for (let d = 1; d <= 5; d++) {
      const maths = [...grid].filter(([k, v]) => k.startsWith(`${d}:`) && v.subject_id === 1).length;
      expect(maths).toBeLessThanOrEqual(2);
    }
    expect(new Set([...grid].filter(([, v]) => v.subject_id === 1).map(([k]) => k.split(":")[0])).size).toBeGreaterThanOrEqual(3);
  });
  it("respects the teacher's daily limit and reports what does not fit", () => {
    const { unplaced } = placeLessons([{ subject_id: 1, teacher_id: 10, periods: 8, difficulty: "heavy" }], [], "", { days: 2, periods: 6, maxPerDay: 3 });
    expect(unplaced).toBe(4); // 2 per subject per day x 2 days placed, the rest cannot fit
  });
  it("puts heavy subjects early and light subjects late in the day", () => {
    const { grid } = placeLessons(lessons, [], "", cfg);
    const p = (id: number) => [...grid].filter(([, v]) => v.subject_id === id).map(([k]) => Number(k.split(":")[1]));
    expect(Math.min(...p(1))).toBe(1);
    expect(Math.max(...p(3))).toBe(6);
  });
});

describe("examDays", () => {
  it("skips Sundays and, unless allowed, Saturdays", () => {
    // 2027-03-01 is a Monday
    expect(examDays("2027-03-01", "2027-03-08", false, 0)).toEqual(["2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04", "2027-03-05", "2027-03-08"]);
    expect(examDays("2027-03-01", "2027-03-08", true, 0)).toContain("2027-03-06");
    expect(examDays("2027-03-01", "2027-03-08", true, 0)).not.toContain("2027-03-07");
  });
  it("leaves rest days between papers", () => {
    expect(examDays("2027-03-01", "2027-03-05", false, 1)).toEqual(["2027-03-01", "2027-03-03", "2027-03-05"]);
  });
  it("returns nothing for an empty range", () => {
    expect(examDays("2027-03-07", "2027-03-07", false, 0)).toEqual([]);
  });
});
