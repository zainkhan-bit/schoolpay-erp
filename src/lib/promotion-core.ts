import { gradeFor, type GradeBand } from "./grading";

/** Promotion rules without any database access, so each one is unit tested. */

export type Mark = { subject: string; marks: number | null; max: number };
export type Hold = { kind: "withheld" | "supplementary"; reason: string };
export type Outcome = "pass" | "fail" | "review" | "pending" | "left";
export type CaseState = "promoted" | "repeating" | "graduated" | "failed" | "review" | "pending" | "blocked" | "final_class" | "excluded";
/** What to do when a student passes overall but is below the pass mark in a subject. */
export type SubjectRule = "review" | "fail" | "ignore";

export type Decision = { outcome: Outcome; code: string; reason: string; percent: number | null; grade: string | null; failed: string[] };

export const STATE_LABEL: Record<CaseState, string> = {
  promoted: "Promoted", repeating: "Repeating", graduated: "Completed school", failed: "Did not pass", review: "Needs a decision",
  pending: "Waiting for result", blocked: "Blocked", final_class: "Ready to complete school", excluded: "Not included",
};
/** States where nothing more happens unless a result is corrected or staff step in. */
export const SETTLED: readonly CaseState[] = ["promoted", "repeating", "graduated"];
export const OPEN_STATES: readonly CaseState[] = ["failed", "review", "pending", "blocked", "final_class"];

const isFail = (b: GradeBand) => /^f$/i.test(b.grade.trim()) || /\bfail/i.test(b.remark);
/** Lowest percentage that isn't a failing grade in the school's own scale; null when the scale has no failing grade. */
export function passMark(scale: GradeBand[]) {
  if (!scale.some(isFail)) return null;
  const passing = scale.filter((b) => !isFail(b));
  return passing.length ? Math.min(...passing.map((b) => b.min)) : null;
}

const list = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));

/** Exact comparison on whole numbers: 57 of 100 is 57%, not 56.99999999999999%. Marks have one decimal, percentages two. */
export const meets = (marks: number, max: number, pass: number) => Math.round(marks * 10) * 10000 >= Math.round(pass * 100) * Math.round(max * 10);

/** A percentage for people. It is never rounded up across the pass mark: 49.96% stays 49.96% when 50% is needed. */
export function showPercent(percent: number, pass?: number | null) {
  const short = percent.toFixed(1);
  return `${pass != null && percent < pass && Number(short) >= pass ? (Math.floor(percent * 100 + 1e-6) / 100).toFixed(2) : short}%`;
}

export const THRESHOLD_UNAVAILABLE = "The passing threshold this exam was published with is unavailable, so staff must review the result";

/** The lowest mark that meets a threshold on a paper: 50% of 75 is 37.5. Marks have one decimal. */
export const marksNeeded = (pass: number, max: number) => Math.ceil((Math.round(pass * 100) * Math.round(max * 10)) / 10000) / 10;

/** What the final result says about one student. `expected` lists the subjects their section was examined in. */
export function decide(input: { marks: Mark[]; expected: string[]; hold?: Hold | null; scale: GradeBand[]; pass: number | null; subjectRule: SubjectRule; /** published without a record of its threshold */ unrecorded?: boolean }): Decision {
  const { marks, scale, pass } = input;
  const done = marks.filter((m) => m.marks !== null);
  const total = done.reduce((s, m) => s + m.max, 0);
  const sum = done.reduce((s, m) => s + m.marks!, 0);
  const percent = total > 0 ? (sum * 100) / total : null;
  const base = { percent, grade: gradeFor(percent, scale)?.grade ?? null, failed: [] as string[] };
  const pending = (code: string, reason: string): Decision => ({ ...base, outcome: "pending", code, reason });

  if (input.hold) return pending(input.hold.kind, `${input.hold.kind === "withheld" ? "Result withheld" : "Waiting for a supplementary exam"}: ${input.hold.reason}`);
  if (!done.length) return pending("no_result", "No final marks have been entered");
  const missing = [...marks.filter((m) => m.marks === null).map((m) => m.subject), ...input.expected.filter((s) => !marks.some((m) => m.subject === s))];
  if (missing.length) return pending("missing_marks", `Marks missing in ${list(missing)}`);
  const invalid = marks.filter((m) => m.max <= 0 || m.marks! < 0 || m.marks! > m.max).map((m) => m.subject);
  if (invalid.length) return pending("invalid_marks", `Marks are out of range in ${list(invalid)}`);

  if (pass === null && input.unrecorded) return { ...base, outcome: "review", code: "threshold_unavailable", reason: THRESHOLD_UNAVAILABLE };
  if (pass === null) return pending("no_pass_rule", "Setup needed: no passing percentage is set for this academic year");
  const failed = marks.filter((m) => !meets(m.marks!, m.max, pass)).map((m) => m.subject);
  const said = showPercent(percent!, pass);
  if (!meets(sum, total, pass)) return { ...base, failed, outcome: "fail", code: "below_pass", reason: `Scored ${said}, below the pass mark of ${pass}%` };
  if (failed.length && input.subjectRule !== "ignore") {
    const reason = `Passed overall with ${said} but was below ${pass}% in ${list(failed)}`;
    return { ...base, failed, outcome: input.subjectRule === "fail" ? "fail" : "review", code: "failed_subjects", reason };
  }
  return { ...base, failed, outcome: "pass", code: "passed", reason: `Passed with ${said}` };
}

/** Changes whenever the result changes, so a correction is noticed and an unchanged re-run is not. */
export const fingerprint = (marks: Mark[], hold?: Hold | null, policy = "") =>
  JSON.stringify([policy, hold ? hold.kind : "", ...marks.map((m) => [m.subject, m.marks, m.max]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))]);

/** Same marks and holds, whatever rule they were judged by. */
export const sameMarks = (a: string, b: string) => Boolean(a && b) && JSON.stringify(JSON.parse(a).slice(1)) === JSON.stringify(JSON.parse(b).slice(1));

export type SectionInfo = { id: number; name: string; class_id: number; class_name: string; grade: number; capacity: number; taken: number };
export type Destination = { section: SectionInfo } | { final: true } | { code: string; reason: string };

/**
 * The next class: one grade up, in the section with the same name, or the class's first section when none matches
 * (the rule the "Promote section" button used).
 */
export function nextSection(from: { grade: number; name: string }, sections: SectionInfo[]): Destination {
  const higher = sections.filter((s) => s.grade > from.grade);
  if (!higher.length) return { final: true };
  const next = higher.filter((s) => s.grade === from.grade + 1);
  if (!next.length) return { code: "no_next_class", reason: `There is no class with sections directly above this one. The next one found is ${higher.sort((a, b) => a.grade - b.grade)[0].class_name}` };
  const classes = [...new Set(next.map((s) => s.class_name))];
  if (classes.length > 1) return { code: "ambiguous_class", reason: `More than one class follows this one (${classes.join(", ")}). Choose where the student goes` };
  const sorted = [...next].sort((a, b) => a.name.localeCompare(b.name));
  return { section: sorted.find((s) => s.name === from.name) ?? sorted[0] };
}

export const fullReason = (s: SectionInfo) => `${s.class_name}${s.name} is full (${s.taken} of ${s.capacity} places taken)`;

/** Does putting the student in a class of this grade go against their result? */
export const overridesResult = (outcome: string, fromGrade: number, grade: number) => (grade > fromGrade ? outcome !== "pass" : outcome === "pass");

/** After a correction, does a settled case still match its result? Returns the reason to review it, or null. */
export function conflictWithResult(settled: { state: CaseState; forced: boolean; outcome: Outcome }, now: Decision): string | null {
  if (settled.forced && now.outcome === settled.outcome) return null; // the override already covers this
  if (settled.state === "repeating") return now.outcome === "pass" ? `Repeating the class, but the corrected result is a pass. ${now.reason}` : null;
  if (now.outcome === "pass") return null;
  return `${settled.state === "graduated" ? "Completed school" : "Promoted"}, but the corrected result no longer supports it. ${now.reason}`;
}
