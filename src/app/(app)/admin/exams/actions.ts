"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requirePermission, permissionScope } from "@/lib/permissions";
import { audit, requireSchoolUser, type SessionUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { parseScale } from "@/lib/grading";
import { currentPolicy, lacksThreshold, policyKey } from "@/lib/passing";
import { evaluateYear, reevaluateExam } from "@/lib/promotion";

export async function createExam(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = z.object({ name: z.string().trim().min(3), term: z.string().trim().min(2), starts_on: z.iso.date(), ends_on: z.iso.date(), max_marks: z.coerce.number().int().min(5).max(200) })
    .refine((v) => v.ends_on >= v.starts_on).safeParse(Object.fromEntries(form));
  if (!d.success) redirect("/admin/exams?error=exam");
  const final = form.get("is_final") === "on";
  const e = await sql.begin(async (tx) => {
    const [row] = await tx<{ id: number }[]>`insert into exams (school_id, name, term, starts_on, ends_on, is_final) values (${user.schoolId}, ${d.data.name}, ${d.data.term}, ${d.data.starts_on}, ${d.data.ends_on}, ${final}) returning id`;
    // a blank sheet for every student and subject they take
    await tx`
      insert into exam_marks (exam_id, student_id, subject_id, max_marks)
      select ${row.id}, s.id, ss.subject_id, ${d.data.max_marks} from students s join section_subjects ss on ss.section_id = s.section_id
      where s.school_id = ${user.schoolId} and s.status = 'active'`;
    return row;
  }).catch((err: { code?: string }) => { if (err.code === "23505" && final) return null; throw err; });
  if (!e) redirect("/admin/exams?error=final");
  await audit(user, "exam.created", "exam", e.id, { name: d.data.name, final });
  revalidatePath("/admin/exams");
  redirect(`/admin/exams?exam=${e.id}&created=1`);
}

export async function setExamStatus(examId: number, status: "scheduled" | "in_progress" | "marking") {
  const user = await requireSchoolUser(["school_admin"]);
  await sql`update exams set status = ${status} where id = ${examId} and school_id = ${user.schoolId} and status <> 'published'`;
  await audit(user, "exam.status_changed", "exam", examId, { status });
  revalidatePath("/admin/exams");
  redirect(`/admin/exams?exam=${examId}`);
}

/** What promotion did with a final exam, as page parameters. A section that failed can be run again from Promotions. */
function promotionNote(r: Awaited<ReturnType<typeof reevaluateExam>>) {
  revalidatePath("/admin/promotions", "layout");
  return r ? (r.failed.length ? `&promofail=${encodeURIComponent(r.failed.join(", "))}` : "&promo=1") : "";
}

/** Publish: refuses while marks are missing or invalid unless forced; then notifies families and students. The final exam also decides promotion. */
export async function publishExam(examId: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const [c] = await sql<{ missing: number; invalid: number; name: string; is_final: boolean; year_id: number | null }[]>`
    select count(*) filter (where m.marks is null)::int as missing, count(*) filter (where m.marks > m.max_marks or m.marks < 0)::int as invalid, e.name, e.is_final, e.academic_year_id as year_id
    from exams e left join exam_marks m on m.exam_id = e.id where e.id = ${examId} and e.school_id = ${user.schoolId} group by e.id`;
  if (!c) redirect("/admin/exams");
  if (c.invalid > 0) redirect(`/admin/exams?exam=${examId}&error=invalid`);
  if (c.missing > 0 && form.get("force") !== "on") redirect(`/admin/exams?exam=${examId}&error=missing&n=${c.missing}`);
  // only the request that actually publishes notifies people; a repeat or a double click just checks promotion again
  const seen = form.get("policy");
  const first = await sql.begin(async (tx) => {
    const [open] = await tx`select 1 from exams where id = ${examId} and status <> 'published' for update`;
    if (!open) return null;
    // the policy goes on the exam with the result, so a later change to the setting never re-marks it
    const policy = await currentPolicy(user.schoolId, c.year_id, tx);
    if (c.is_final && policy.percent === null) return "nopolicy" as const;
    if (typeof seen === "string" && seen !== policyKey(policy)) return "policychanged" as const;
    await tx`update exams set status = 'published', published_at = now(), pass_percent = ${policy.percent}, pass_source = ${policy.source}, pass_subject_rule = ${policy.subjectRule} where id = ${examId}`;
    await tx`
    insert into notifications (user_id, title, body, link)
    select distinct u, 'Results published', ${`${c.name} results are now available.`}, case when u = s.user_id then '/student/results' else '/parent/results' end
    from students s left join guardians g on g.id = s.guardian_id cross join lateral unnest(array[s.user_id, g.user_id]) u
    where s.school_id = ${user.schoolId} and s.status = 'active' and u is not null`;
    return policy;
  });
  if (typeof first === "string") redirect(`/admin/exams?exam=${examId}&error=${first}`);
  if (first) await audit(user, "exam.published", "exam", examId, { missing: c.missing, passPercent: first.percent, passSource: first.source, subjectRule: first.subjectRule }, "warning");
  const note = promotionNote(await reevaluateExam(user.schoolId, examId, user.id));
  revalidatePath("/admin/exams");
  redirect(`/admin/exams?exam=${examId}&published=1${note}`);
}

export async function unpublishExam(examId: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const reason = String(form.get("reason") ?? "").trim().slice(0, 500);
  const [exam] = await sql<{ status: string; pass_percent: number | null }[]>`select status, pass_percent from exams where id = ${examId} and school_id = ${user.schoolId}`;
  if (exam?.status !== "published") redirect(`/admin/exams?exam=${examId}`);
  // publishing again judges it by today's rule, so replacing an unknown threshold needs a reason on record
  if (lacksThreshold(exam) && reason.length < 10) redirect(`/admin/exams?exam=${examId}&error=reason`);
  await sql`update exams set status = 'marking', published_at = null where id = ${examId} and school_id = ${user.schoolId}`;
  await audit(user, "exam.unpublished", "exam", examId, { passPercent: exam.pass_percent, ...(reason && { reason }) }, "warning");
  // nobody is moved back; students already promoted on this result are flagged for review
  promotionNote(await reevaluateExam(user.schoolId, examId, user.id));
  revalidatePath("/admin/exams");
  redirect(`/admin/exams?exam=${examId}`);
}

/** Choose which exam decides promotion for its academic year. It can't change once students were placed on its result. */
export async function setFinalExam(examId: number, final: boolean) {
  const user = await requireSchoolUser(["school_admin"]);
  const back = `/admin/exams?exam=${examId}`;
  const [exam] = await sql<{ year_id: number | null }[]>`select academic_year_id as year_id from exams where id = ${examId} and school_id = ${user.schoolId}`;
  if (!exam) redirect("/admin/exams");
  if (!exam.year_id) redirect(`${back}&error=noyear`);
  const ok = await sql.begin(async (tx) => {
    const [used] = await tx`select 1 from promotion_cases p join exams e on e.id = p.exam_id where e.school_id = ${user.schoolId} and e.academic_year_id = ${exam.year_id} and e.is_final and e.id ${final ? tx`<>` : tx`=`} ${examId}
      and p.state in ('promoted','repeating','graduated') limit 1`;
    if (used) return false;
    if (final) await tx`update exams set is_final = false where school_id = ${user.schoolId} and academic_year_id = ${exam.year_id} and is_final and id <> ${examId}`;
    await tx`update exams set is_final = ${final} where id = ${examId}`;
    return true;
  });
  if (!ok) redirect(`${back}&error=finalused`);
  await audit(user, "exam.final_changed", "exam", examId, { final }, "warning");
  const [open] = await sql`select 1 from promotion_cases where school_id = ${user.schoolId} and from_year_id = ${exam.year_id} limit 1`;
  const note = promotionNote(final ? await reevaluateExam(user.schoolId, examId, user.id) : open ? await evaluateYear(user.schoolId, exam.year_id, user.id) : null);
  revalidatePath("/admin/exams");
  redirect(`${back}&final=${final ? "on" : "off"}${note}`);
}

/** Keep one student's result back, or record that they still have a supplementary exam to sit. Families don't see held marks. */
export async function addHold(examId: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const back = `/admin/exams/holds?exam=${examId}`;
  const d = z.object({ admission_no: z.string().trim().min(1).max(40), kind: z.enum(["withheld", "supplementary"]), reason: z.string().trim().min(3).max(300) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`${back}&error=form`);
  const [s] = await sql<{ id: number }[]>`select s.id from students s join exam_roster r on r.student_id = s.id and r.exam_id = ${examId}
    where s.school_id = ${user.schoolId} and lower(s.admission_no) = lower(${d.data.admission_no}) and exists (select 1 from exams e where e.id = ${examId} and e.school_id = ${user.schoolId})`;
  if (!s) redirect(`${back}&error=student`);
  const r = await sql`insert into result_holds (school_id, exam_id, student_id, kind, reason, created_by) values (${user.schoolId}, ${examId}, ${s.id}, ${d.data.kind}, ${d.data.reason}, ${user.id}) on conflict do nothing`;
  if (!r.count) redirect(`${back}&error=exists`);
  await audit(user, "exam.result_held", "student", s.id, { examId, kind: d.data.kind, reason: d.data.reason }, "warning");
  promotionNote(await reevaluateExam(user.schoolId, examId, user.id, [s.id]));
  redirect(`${back}&saved=1`);
}

export async function releaseHold(holdId: number) {
  const user = await requireSchoolUser(["school_admin"]);
  const [h] = await sql<{ exam_id: number; student_id: number }[]>`update result_holds set released_at = now(), released_by = ${user.id} where id = ${holdId} and school_id = ${user.schoolId} and released_at is null returning exam_id, student_id`;
  if (!h) redirect("/admin/exams/holds");
  await audit(user, "exam.result_released", "student", h.student_id, { examId: h.exam_id }, "warning");
  promotionNote(await reevaluateExam(user.schoolId, h.exam_id, user.id, [h.student_id]));
  redirect(`/admin/exams/holds?exam=${h.exam_id}&released=1`);
}

/** Ping the subject teachers of sheets that still have gaps. */
export async function remindTeachers(examId: number, classId: number, subjectId: number) {
  const user = await requireSchoolUser(["school_admin"]);
  const r = await sql`
    insert into notifications (user_id, title, body, link)
    select distinct e.user_id, 'Marks missing', ${"Please complete the marks for the current exam."}, '/teacher/gradebook?exam=' || ${examId} || '&section=' || se.id || '&subject=' || ${subjectId}
    from section_subjects ss join sections se on se.id = ss.section_id join employees e on e.id = ss.teacher_id
    where se.class_id = ${classId} and ss.subject_id = ${subjectId} and e.user_id is not null
      and exists (select 1 from exam_marks m join exam_roster r on r.exam_id = m.exam_id and r.student_id = m.student_id where m.exam_id = ${examId} and m.subject_id = ${subjectId} and r.section_id = se.id and m.marks is null)`;
  await audit(user, "exam.reminder_sent", "exam", examId, { classId, subjectId, teachers: r.count });
  redirect(`/admin/exams?exam=${examId}&reminded=${r.count}`);
}

export async function saveScale(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const scale = parseScale(String(form.get("scale") ?? ""));
  if (!scale) redirect("/admin/exams/grading?error=1");
  await sql`insert into school_settings (school_id, key, value) values (${user.schoolId}, 'grading_scale', ${sql.json(scale)})
    on conflict (school_id, key) do update set value = excluded.value, updated_at = now()`;
  await audit(user, "exam.grading_scale_saved", "school", user.schoolId);
  redirect("/admin/exams/grading?saved=1");
}

/** The passing percentage of one academic year. Published results are never judged again by it, also when their own percentage is unknown. */
export async function savePassingPercent(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = z.object({ year_id: z.coerce.number().int().positive(), percent: z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/).transform(Number).pipe(z.number().min(1).max(100)) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect("/admin/exams/grading?error=percent#passing");
  const { year_id: yearId, percent } = d.data;
  const r = await sql`insert into passing_policies (school_id, academic_year_id, percent, set_by)
    select ${user.schoolId}, id, ${percent}, ${user.id} from academic_years where id = ${yearId} and school_id = ${user.schoolId}
    on conflict (academic_year_id) do update set percent = excluded.percent, set_by = excluded.set_by, set_at = now()`;
  if (!r.count) redirect("/admin/exams/grading?error=percent#passing");
  await audit(user, "exam.passing_percentage_saved", "academic_year", yearId, { percent }, "warning");
  revalidatePath("/admin/exams", "layout");
  redirect("/admin/exams/grading?saved=1#passing");
}

/** Shared by the admin sheet and the teacher gradebook. Teachers may only save their own section-subjects, and not after publishing. */
export async function saveMarks(examId: number, sectionId: number, subjectId: number, back: string, form: FormData) {
  const user: SessionUser = await requireSchoolUser(["school_admin", "teacher"]);
  await requirePermission(user, "exams.enter_marks");
  const scope = await permissionScope(user);
  const [ok] = await sql<{ status: string }[]>`
    select e.status from exams e join sections se on se.id = ${sectionId} join classes c on c.id = se.class_id
    where e.id = ${examId} and e.school_id = ${user.schoolId} and c.school_id = ${user.schoolId}
      and exists (select 1 from section_subjects ss where ss.section_id = se.id and ss.subject_id = ${subjectId})
      ${user.role === "teacher" ? sql`and exists (select 1 from section_subjects ss join employees em on em.id = ss.teacher_id where ss.section_id = se.id and ss.subject_id = ${subjectId} and em.user_id = ${user.id})` : sql``}`;
  const sep = back.includes("?") ? "&" : "?";
  if (!ok) redirect(`${back}${sep}error=access`);
  if (ok.status === "published" && user.role === "teacher") redirect(`${back}${sep}error=published`);
  // The maximum belongs to the paper: one value for the whole class, set by the exam office. A teacher's form can't change it.
  const paper = sql`em.exam_id = ${examId} and em.subject_id = ${subjectId} and em.student_id in (
    select r.student_id from exam_roster r join sections rs on rs.id = r.section_id
    where r.exam_id = ${examId} and rs.class_id = (select class_id from sections where id = ${sectionId}))`;
  const [stored] = await sql<{ max: number | null }[]>`select max(em.max_marks)::float as max from exam_marks em where ${paper}`;
  const asked = Math.min(1000, Math.max(1, Number(form.get("max_marks")) || 100));
  const max = user.role === "teacher" ? stored?.max ?? 100 : asked;
  let bad = 0;
  const rows: { student_id: number; marks: number | null; remarks: string }[] = [];
  for (const [k, v] of form.entries()) {
    if (!k.startsWith("m_")) continue;
    const studentId = Number(k.slice(2));
    if (!Number.isInteger(studentId) || studentId <= 0) continue;
    const raw = String(v).trim().toUpperCase();
    const marks = raw === "" ? null : raw === "AB" ? 0 : Number(raw);
    if (marks !== null && (!Number.isFinite(marks) || marks < 0 || marks > max)) { bad++; continue; }
    rows.push({ student_id: studentId, marks, remarks: (raw === "AB" ? "Absent" : String(form.get(`r_${studentId}`) ?? "")).slice(0, 200) });
  }
  // The whole sheet in one statement; only students who sat the exam in this section are written.
  if (rows.length) await sql.begin(async (tx) => {
    if (user.role !== "teacher") await tx`update exam_marks em set max_marks = ${max} where ${paper} and em.max_marks <> ${max} and coalesce(em.marks, 0) <= ${max}`;
    await tx`
      insert into exam_marks (exam_id, student_id, subject_id, marks, max_marks, remarks, entered_by)
      select ${examId}, s.student_id, ${subjectId}, r.marks, ${max}, r.remarks, ${user.id}
      from jsonb_to_recordset(${sql.json(rows)}) as r(student_id int, marks numeric, remarks text)
      join exam_roster s on s.exam_id = ${examId} and s.student_id = r.student_id and s.section_id = ${sectionId}
      on conflict (exam_id, student_id, subject_id) do update set marks = excluded.marks, max_marks = excluded.max_marks, remarks = excluded.remarks, entered_by = excluded.entered_by
      ${scope === "own" ? sql`where exam_marks.entered_by = ${user.id}` : sql``}`;
  });
  await audit(user, "exam.marks_saved", "exam", examId, { sectionId, subjectId, rejected: bad });
  // correcting a published final result can change who should have been promoted
  if (ok.status === "published" && rows.length) promotionNote(await reevaluateExam(user.schoolId!, examId, user.id, rows.map((r) => r.student_id)));
  revalidatePath("/admin/exams");
  redirect(`${back}${sep}${bad ? `error=range&n=${bad}` : "saved=1"}`);
}
