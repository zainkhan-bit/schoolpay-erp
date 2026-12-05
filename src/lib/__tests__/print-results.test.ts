import { describe, expect, it } from "vitest";
import { DEFAULT_SCALE } from "../grading";
import { buildResults } from "../print-results";

const st = (id: number, name: string) => ({ id, full_name: name, admission_no: `A${id}`, roll_no: id, guardian: null, days: 10, present: 9 });
const subjects = [{ subject_id: 1, subject: "Maths", avg: 60, high: 90 }, { subject_id: 2, subject: "English", avg: 70, high: 80 }];

describe("buildResults", () => {
  it("totals marks, grades and ranks with ties sharing a position", () => {
    const rows = buildResults([st(1, "A"), st(2, "B"), st(3, "C")], [
      { student_id: 1, subject_id: 1, marks: 90, max_marks: 100 }, { student_id: 1, subject_id: 2, marks: 80, max_marks: 100 },
      { student_id: 2, subject_id: 1, marks: 50, max_marks: 100 }, { student_id: 2, subject_id: 2, marks: 40, max_marks: 100 },
      { student_id: 3, subject_id: 1, marks: 85, max_marks: 100 }, { student_id: 3, subject_id: 2, marks: 85, max_marks: 100 },
    ], subjects, DEFAULT_SCALE);
    expect(rows.map((r) => [r.obtained, r.total])).toEqual([[170, 200], [90, 200], [170, 200]]);
    expect(rows[0].position).toBe(1);
    expect(rows[2].position).toBe(1);
    expect(rows[1].position).toBe(3);
    expect(rows[0].grade).toBeTruthy();
  });

  it("counts blank marks as missing and leaves students without marks unranked at the bottom", () => {
    const rows = buildResults([st(1, "A"), st(2, "B")], [
      { student_id: 1, subject_id: 1, marks: 70, max_marks: 100 }, { student_id: 1, subject_id: 2, marks: null, max_marks: 100 },
    ], subjects, DEFAULT_SCALE);
    expect(rows[0].missing).toBe(1);
    expect(rows[0].percent).toBe(70);
    expect(rows[1].percent).toBeNull();
    expect(rows[1].position).toBe(2);
  });
});
