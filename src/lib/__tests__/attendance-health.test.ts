import { expect, it } from "vitest";
import { attendanceHealth } from "../attendance-core";

it("scores complete registers and separates closure, missing, and partial marks", () => {
  expect(attendanceHealth(10, 0, 0, true)).toEqual({ label: "School closed", score: null });
  expect(attendanceHealth(10, 0, 0, false)).toEqual({ label: "Register not taken", score: null });
  expect(attendanceHealth(10, 5, 4, false)).toEqual({ label: "5 unmarked", score: null });
  expect(attendanceHealth(10, 10, 8, false)).toEqual({ label: "80.0%", score: 80 });
});
