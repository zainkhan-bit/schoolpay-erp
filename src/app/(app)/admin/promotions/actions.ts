"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { parseIds } from "@/lib/ids";
import { completeSchool, confirmRepeat, correctCase, evaluateYear, forcePromote, placePassed, startAcademicYear, type Outcomes } from "@/lib/promotion";
import { STATE_LABEL, type CaseState } from "@/lib/promotion-core";
import { schoolClock } from "@/lib/school-filters";
import { saveSetting } from "@/lib/settings";

export type BulkState = { error?: string; title?: string; outcomes?: Outcomes } | undefined;

const admin = () => requireSchoolUser(["school_admin"]);
const caseIds = async (schoolId: number, form: FormData) => {
  const ids = parseIds(form.getAll("cases"));
  return ids.length ? (await sql<{ id: number }[]>`select p.id from promotion_cases p join students s on s.id = p.student_id where p.school_id = ${schoolId} and p.id = any(${ids}::int[]) order by s.full_name, p.id`).map((r) => r.id) : [];
};
const refresh = () => { revalidatePath("/admin/promotions", "layout"); revalidatePath("/admin/students", "layout"); };

/** Work out (or check again) everyone in a year. */
export async function checkYear(yearId: number) {
  const user = await admin();
  const r = await evaluateYear(user.schoolId, yearId, user.id);
  await audit(user, "promotion.checked", "academic_year", yearId, r);
  refresh();
  redirect(`/admin/promotions?year=${yearId}&${r.failed.length ? `failed=${encodeURIComponent(r.failed.join(", "))}` : "checked=1"}`);
}

/** One action on every ticked student; each succeeds or fails on its own and is listed with its result. */
export async function bulkPromotion(_prev: BulkState, form: FormData): Promise<BulkState> {
  const user = await admin();
  const action = z.enum(["retry", "repeat", "complete", "force", "place"]).safeParse(form.get("action"));
  if (!action.success) return { error: "Choose what to do." };
  const ids = await caseIds(user.schoolId, form);
  if (!ids.length) return { error: "Select at least one student." };
  const base = { schoolId: user.schoolId, actorId: user.id, caseIds: ids };
  const reason = String(form.get("reason") ?? "").trim().slice(0, 500);
  const to = String(form.get("to") ?? "");
  let outcomes: Outcomes;
  if (action.data === "retry") {
    const rows = await sql<{ student_id: number; from_year_id: number }[]>`select student_id, from_year_id from promotion_cases where id = any(${ids}::int[])`;
    const failed: string[] = [];
    for (const year of new Set(rows.map((r) => r.from_year_id))) failed.push(...(await evaluateYear(user.schoolId, year, user.id, { studentIds: rows.filter((r) => r.from_year_id === year).map((r) => r.student_id) })).failed);
    outcomes = (await sql<{ id: number; name: string; state: CaseState; reason: string }[]>`select s.id, s.full_name as name, p.state, p.reason from promotion_cases p join students s on s.id = p.student_id where p.id = any(${ids}::int[]) order by s.full_name, p.id`)
      .map((r) => ({ studentId: r.id, name: r.name, ok: ["promoted", "repeating", "graduated"].includes(r.state), message: `${STATE_LABEL[r.state]}. ${r.reason}` }));
    if (failed.length) return { error: `Could not check ${failed.join(", ")}. Nothing was changed there, so you can try again.`, outcomes };
  } else if (action.data === "repeat") outcomes = await confirmRepeat({ ...base, sectionId: Number(to) || undefined, note: reason });
  else if (action.data === "complete") outcomes = await completeSchool(base);
  else {
    if (to !== "complete" && !(Number(to) > 0)) return { error: "Choose the class and section to promote into." };
    if (action.data === "place") outcomes = await placePassed({ ...base, sectionId: Number(to) });
    else {
      if (reason.length < 10) return { error: "Give a reason of at least 10 characters. It is kept with each student's record." };
      outcomes = await forcePromote({ ...base, to: to === "complete" ? "complete" : Number(to), reason });
    }
  }
  const done = outcomes.filter((o) => o.ok).length;
  await audit(user, `promotion.${action.data}`, "promotion_case", ids.length === 1 ? ids[0] : "", { cases: ids.length, done, ...(reason ? { reason } : {}) }, action.data === "force" ? "warning" : "info");
  refresh();
  return { title: `${done} of ${outcomes.length} done`, outcomes };
}

export async function correctPromotion(caseId: number, _prev: BulkState, form: FormData): Promise<BulkState> {
  const user = await admin();
  const choice = String(form.get("choice") ?? "");
  const action = choice === "keep" || choice === "undo" ? choice : choice === "move" && Number(form.get("to")) > 0 ? { sectionId: Number(form.get("to")) } : null;
  if (!action) return { error: choice === "move" ? "Choose the class and section." : "Choose what should happen." };
  const reason = String(form.get("reason") ?? "").trim().slice(0, 500);
  const r = await correctCase({ schoolId: user.schoolId, actorId: user.id, caseId, action, reason, acknowledged: form.get("ack") === "on", override: form.get("override") === "on", seen: String(form.get("seen") ?? "") });
  if (!r.ok) return { error: r.message };
  await audit(user, "promotion.corrected", "promotion_case", caseId, { choice, reason, ...(typeof action === "object" ? action : {}) }, "warning");
  refresh();
  return { title: r.message, outcomes: [] };
}

/** Start the next academic year: places held by promotion become the students' live classes. */
export async function startYear(yearId: number, fromYearId: number) {
  const user = await admin();
  const { today } = await schoolClock(user.schoolId);
  const r = await sql.begin((tx) => startAcademicYear(tx, user.schoolId, yearId, today));
  if (!r.ok) redirect(`/admin/promotions?year=${fromYearId}&error=${r.error}`);
  await audit(user, "academic_year.started", "academic_year", yearId, r, "warning");
  revalidatePath("/", "layout");
  redirect(`/admin/promotions?year=${fromYearId}&started=${r.moved}&carried=${r.carried}`);
}

export async function saveSubjectRule(form: FormData) {
  const user = await admin();
  const rule = z.enum(["review", "fail", "ignore"]).catch("review").parse(form.get("subject_rule"));
  await saveSetting(user.schoolId, "promotion", { subjectRule: rule });
  await audit(user, "promotion.rule_saved", "school", user.schoolId, { rule });
  redirect("/admin/exams/grading?saved=1");
}
