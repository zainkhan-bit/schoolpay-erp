import { describe, expect, it } from "vitest";
import { gradeFor, parseScale, rank } from "../grading";

describe("grading", () => {
  it("maps percentages to bands", () => {
    expect(gradeFor(95)?.grade).toBe("A+");
    expect(gradeFor(80)?.grade).toBe("A");
    expect(gradeFor(39.9)?.grade).toBe("F");
    expect(gradeFor(null)).toBeNull();
  });
  it("ranks with ties", () => {
    const xs = [{ s: 90 }, { s: 80 }, { s: 90 }, { s: 70 }];
    const r = rank(xs, (x) => x.s);
    expect(xs.map((x) => r.get(x))).toEqual([1, 3, 1, 4]);
  });
  it("parses a custom scale and rejects bad rows", () => {
    expect(parseScale("A, 85, Great\nB, 60\nF, 0")?.map((b) => b.grade)).toEqual(["A", "B", "F"]);
    expect(parseScale("A, 120")).toBeNull();
  });
});
