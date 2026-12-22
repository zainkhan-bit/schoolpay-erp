import { describe, expect, it } from "vitest";
import { DEFAULT_SCALE } from "../grading";
import { conflictWithResult, decide, fingerprint, marksNeeded, meets, nextSection, passMark, sameMarks, showPercent, type Mark, type SectionInfo } from "../promotion-core";

const m = (subject: string, marks: number | null, max = 100): Mark => ({ subject, marks, max });
const run = (marks: Mark[], extra: Partial<Parameters<typeof decide>[0]> = {}) => decide({ marks, expected: marks.map((x) => x.subject), scale: DEFAULT_SCALE, pass: 40, subjectRule: "review", ...extra });

describe("pass mark", () => {
  it("is the lowest grade that isn't a fail", () => expect(passMark(DEFAULT_SCALE)).toBe(40));
  it("follows the school's own scale", () => expect(passMark([{ grade: "P", min: 33, remark: "Pass" }, { grade: "U", min: 0, remark: "Failed" }])).toBe(33));
  it("is unknown without a failing grade", () => expect(passMark([{ grade: "A", min: 50, remark: "Good" }, { grade: "B", min: 0, remark: "OK" }])).toBeNull());
});

describe("published without a recorded threshold", () => {
  it("is left to staff instead of being judged", () => {
    expect(run([m("Maths", 95)], { pass: null, unrecorded: true })).toMatchObject({ outcome: "review", code: "threshold_unavailable", percent: 95 });
    expect(run([m("Maths", 95)], { pass: null })).toMatchObject({ outcome: "pending", code: "no_pass_rule" });
    expect(run([m("Maths", null)], { pass: null, unrecorded: true }).code).toBe("no_result");
  });
  it("tells a changed mark from a changed rule", () => {
    const a = fingerprint([m("Maths", 45)], null, "40/review");
    expect(sameMarks(a, fingerprint([m("Maths", 45)], null, "null/review"))).toBe(true);
    expect(sameMarks(a, fingerprint([m("Maths", 46)], null, "40/review"))).toBe(false);
    expect(sameMarks(a, fingerprint([m("Maths", 45)], { kind: "withheld", reason: "Fees" }, "40/review"))).toBe(false);
    expect(sameMarks("", a)).toBe(false);
  });
});

describe("marks needed", () => {
  it.each([[50, 100, 50], [50, 75, 37.5], [33.33, 50, 16.7], [40, 25, 10], [57, 100, 57]])("%s%% of %s marks is %s", (pass, max, need) => {
    expect(marksNeeded(pass, max)).toBe(need);
    expect(meets(need, max, pass)).toBe(true);
    expect(meets(need - 0.1, max, pass)).toBe(false);
  });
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
  it("waits for setup when no passing percentage exists", () => expect(run([m("Maths", 80)], { pass: null })).toMatchObject({ outcome: "pending", code: "no_pass_rule" }));
  it("uses the school's percentage: 45% passes at 40% and fails at 50%", () => {
    expect(run([m("Maths", 45)], { pass: 40 }).outcome).toBe("pass");
    expect(run([m("Maths", 45)], { pass: 50 })).toMatchObject({ outcome: "fail", code: "below_pass" });
    expect(run([m("Maths", 50)], { pass: 50 }).outcome).toBe("pass");
  });
  it("is exact at the threshold, whatever the maximum marks", () => {
    for (const pass of [33, 33.33, 40, 50, 55.5, 57]) for (const max of [100, 50, 75]) {
      const need = Math.ceil(pass * max / 10 - 1e-9) / 10; // lowest mark with one decimal that reaches the percentage
      expect([pass, max, meets(need, max, pass)]).toEqual([pass, max, true]);
      expect([pass, max, meets(Math.round(need * 10 - 1) / 10, max, pass)]).toEqual([pass, max, false]);
    }
    expect(run([m("A", 0.1, 0.3), m("B", 0.2, 0.3)], { pass: 50 }).outcome).not.toBe("fail");
  });
  it("never shows a fail rounded up to the pass mark", () => {
    expect(showPercent(49.96, 50)).toBe("49.96%");
    expect(showPercent(49.94, 50)).toBe("49.9%");
    expect(showPercent(50, 50)).toBe("50.0%");
  });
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
    expect(fingerprint([m("A", 2)], null, "40/review")).not.toBe(fingerprint([m("A", 2)], null, "50/review"));
  });
});
