import { describe, expect, it } from "vitest";
import { autoAssign, isoDow, suggestFor, weekBounds, type CoverTeacher } from "../cover-core";

const teachers: CoverTeacher[] = [
  { id: 1, name: "Absent Ali", subjects: [10], busy: [1, 2, 3], coversThisWeek: 0 },
  { id: 2, name: "Busy Bilal", subjects: [10], busy: [1, 2], coversThisWeek: 0 },
  { id: 3, name: "Free Fatima", subjects: [20], busy: [4], coversThisWeek: 0 },
  { id: 4, name: "Maths Maryam", subjects: [10], busy: [5], coversThisWeek: 2 },
  { id: 5, name: "On leave Omar", subjects: [10], busy: [], coversThisWeek: 0 },
];
const absent = new Set([1, 5]);

describe("cover planner", () => {
  it("never suggests the absent teacher, someone on leave or someone already teaching", () => {
    const s = suggestFor({ slotId: 1, period: 1, subjectId: 10, absentTeacherId: 1, coverTeacherId: null }, teachers, absent);
    expect(s.map((t) => t.id)).toEqual([4, 3]);
  });
  it("prefers the same subject, then the fairest load", () => {
    const s = suggestFor({ slotId: 2, period: 3, subjectId: 10, absentTeacherId: 1, coverTeacherId: null }, teachers, absent);
    expect(s[0]).toMatchObject({ id: 2, sameSubject: true, coversThisWeek: 0 });
    expect(s.map((t) => t.id)).toEqual([2, 4, 3]);
  });
  it("auto-assigns without double-booking anyone", () => {
    const plan = autoAssign(
      [
        { slotId: 11, period: 3, subjectId: 10, absentTeacherId: 1, coverTeacherId: null },
        { slotId: 12, period: 3, subjectId: 10, absentTeacherId: 5, coverTeacherId: null },
        { slotId: 13, period: 1, subjectId: 20, absentTeacherId: 1, coverTeacherId: null },
        { slotId: 14, period: 2, subjectId: 10, absentTeacherId: 1, coverTeacherId: 4 },
      ],
      teachers,
      absent,
    );
    expect(plan).toEqual([
      { slotId: 13, teacherId: 3 },
      { slotId: 11, teacherId: 2 },
      { slotId: 12, teacherId: 4 },
    ]);
  });
  it("works out week bounds and weekdays", () => {
    expect(weekBounds("2026-12-05")).toEqual(["2026-11-30", "2026-12-06"]);
    expect(isoDow("2026-12-05")).toBe(6);
    expect(isoDow("2026-12-06")).toBe(7);
  });
});
