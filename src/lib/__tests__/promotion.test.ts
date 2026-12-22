import { describe, expect, it } from "vitest";
import { DEFAULT_SCALE } from "../grading";
import { conflictWithResult, decide, fingerprint, nextSection, passMark, type Mark, type SectionInfo } from "../promotion-core";

const m = (subject: string, marks: number | null, max = 100): Mark => ({ subject, marks, max });
const run = (marks: Mark[], extra: Partial<Parameters<typeof decide>[0]> = {}) => decide({ marks, expected: marks.map((x) => x.subject), scale: DEFAULT_SCALE, subjectRule: "review", ...extra });

describe("pass mark", () => {
  it("is the lowest grade that isn't a fail", () => expect(passMark(DEFAULT_SCALE)).toBe(40));
  it("follows the school's own scale", () => expect(passMark([{ grade: "P", min: 33, remark: "Pass" }, { grade: "U", min: 0, remark: "Failed" }])).toBe(33));
  it("is unknown without a failing grade", () => expect(passMark([{ grade: "A", min: 50, remark: "Good" }, { grade: "B", min: 0, remark: "OK" }])).toBeNull());
});

describe("outcome", () => {
  it("passes exactly on the pass mark, fails just below", () => {
    expect(run([m("Maths", 40)]).outcome).toBe("pass");
    expect(run([m("Maths", 39.9)])).toMatchObject({ outcome: "fail", code: "below_pass", failed: ["Maths"] });
  });
  it("weights subjects by their maximum marks, like the report card", () => expect(run([m("Maths", 50, 50), m("Art", 40, 100)]).percent).toBeCloseTo(60));
  it("sends a failed subject to staff by default; the school can fail or ignore it", () => {
    const marks = [m("Maths", 30), m("English", 90)];
    expect(run(marks)).toMatchObject({ outcome: "review", code: "failed_subjects", failed: ["Maths"] });
    expect(run(marks, { subjectRule: "fail" }).outcome).toBe("fail");
    expect(run(marks, { subjectRule: "ignore" }).outcome).toBe("pass");
  });
  it.each([
    ["no marks at all", [m("Maths", null)], {}, "no_result"],
    ["a blank subject", [m("Maths", 80), m("English", null)], {}, "missing_marks"],
    ["a subject with no sheet", [m("Maths", 80)], { expected: ["Maths", "English"] }, "missing_marks"],
    ["marks above the maximum", [m("Maths", 110)], {}, "invalid_marks"],
    ["a withheld result", [m("Maths", 80)], { hold: { kind: "withheld", reason: "Inquiry" } }, "withheld"],
    ["a supplementary exam", [m("Maths", 20)], { hold: { kind: "supplementary", reason: "Maths resit" } }, "supplementary"],
  ] as const)("waits for %s", (_n, marks, extra, code) => expect(run([...marks], extra as never)).toMatchObject({ outcome: "pending", code }));
  it("asks staff when the scale has no failing grade", () => expect(run([m("Maths", 80)], { scale: [{ grade: "A", min: 0, remark: "Fine" }] })).toMatchObject({ outcome: "review", code: "no_pass_rule" }));
});

describe("destination", () => {
  const s = (id: number, grade: number, name: string, class_name = `Grade ${grade}`): SectionInfo => ({ id, name, grade, class_id: grade, class_name, capacity: 30, taken: 0 });
  const all = [s(1, 1, "A"), s(2, 2, "B"), s(3, 2, "A"), s(4, 4, "A")];
  it("keeps the section name", () => expect(nextSection({ grade: 1, name: "B" }, all)).toMatchObject({ section: { id: 2 } }));
  it("uses the first section when the name doesn't exist", () => expect(nextSection({ grade: 1, name: "Z" }, all)).toMatchObject({ section: { id: 3 } }));
  it("stops at the highest class", () => expect(nextSection({ grade: 4, name: "A" }, all)).toEqual({ final: true }));
  it("reports a gap", () => expect(nextSection({ grade: 2, name: "A" }, all)).toMatchObject({ code: "no_next_class" }));
  it("reports two classes on the same level", () => expect(nextSection({ grade: 1, name: "A" }, [...all, s(9, 2, "A", "Grade 2 Science")])).toMatchObject({ code: "ambiguous_class" }));
});

describe("corrections", () => {
  const pass = run([m("Maths", 80)]), fail = run([m("Maths", 10)]);
  it("flags a promotion that turned into a fail and a repeat that turned into a pass", () => {
    expect(conflictWithResult({ state: "promoted", forced: false, outcome: "pass" }, fail)).toMatch(/no longer supports/);
    expect(conflictWithResult({ state: "repeating", forced: false, outcome: "fail" }, pass)).toMatch(/is a pass/);
    expect(conflictWithResult({ state: "promoted", forced: false, outcome: "pass" }, pass)).toBeNull();
  });
  it("leaves an override alone while the result it overrode still stands", () => {
    expect(conflictWithResult({ state: "promoted", forced: true, outcome: "fail" }, fail)).toBeNull();
    expect(conflictWithResult({ state: "promoted", forced: true, outcome: "pending" }, fail)).not.toBeNull();
  });
  it("fingerprints ignore order but not values", () => {
    expect(fingerprint([m("B", 1), m("A", 2)])).toBe(fingerprint([m("A", 2), m("B", 1)]));
    expect(fingerprint([m("A", 2)])).not.toBe(fingerprint([m("A", 3)]));
    expect(fingerprint([m("A", 2)])).not.toBe(fingerprint([m("A", 2)], { kind: "withheld", reason: "x" }));
  });
});
