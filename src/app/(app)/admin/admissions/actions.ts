"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql, together } from "@/lib/db";
import { FEE_KINDS } from "@/lib/fee-periods";
import { feesDue, invoiceLines } from "@/lib/fee-run";
import { schoolClock } from "@/lib/school-filters";
import { findDuplicates } from "@/lib/queries/admissions";
import { checkLimit } from "@/lib/subscription";
import { queueDirect } from "@/lib/delivery";

/** Applicants have no account yet, so their updates go to the email address on the form. */
async function tellApplicant(schoolId: number, a: { guardian_email: string; guardian_name: string; student_name: string }, ref: string, title: string, body: string) {
  if (!a.guardian_email) return false;
  return queueDirect({ schoolId, channel: "email", recipient: a.guardian_email, category: "admissions", title: `${title} (${ref})`, body: `Dear ${a.guardian_name}, ${body}`, link: "/apply/status" });
}

async function load(schoolId: number, ref: string) {
  const [a] = await sql<{ id: number; status: string; student_name: string; gender: string; date_of_birth: Date | null; applying_class_id: number; applying_section: string; guardian_name: string; guardian_relationship: string; guardian_phone: string; guardian_email: string; guardian_cnic: string; address: string; needs_transport: boolean }[]>`
    select * from applications where school_id = ${schoolId} and ref_no = ${ref}`;
  return a;
}

export async function toggleCheck(ref: string, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const checkId = Number(form.get("check_id"));
  const a = await load(user.schoolId, ref);
  if (!a || !["submitted", "under_review", "changes_requested"].includes(a.status)) return;
  // The duplicate check says what the search found; ticking it means a person has looked at that.
  const same = await findDuplicates(user.schoolId, a);
  const found = same.length ? `${same.length} similar: ${same.map((s) => `${s.full_name} (${s.admission_no})`).join(", ").slice(0, 160)}` : "No match found";
  await together(async () => {
    await sql`
      update application_checks set done = not done,
        result = case when done then 'Pending' when label = 'Duplicate check' then ${found} else 'Verified' end
      where id = ${checkId} and application_id = ${a.id}`;
    await sql`update applications set status = 'under_review', reviewed_by = ${user.id}, reviewed_at = now() where id = ${a.id} and status = 'submitted'`;
    await audit(user, "admission.check_toggled", "application", ref, { check_id: checkId });
  });
  revalidatePath(`/admin/admissions/${ref}`);
}

export async function approveApplication(ref: string) {
  const user = await requireSchoolUser(["school_admin"]);
  const a = await load(user.schoolId, ref);
  if (!a || !["submitted", "under_review"].includes(a.status)) redirect(`/admin/admissions/${ref}`);
  const [pending] = await sql<{ n: number }[]>`select count(*)::int as n from application_checks where application_id = ${a.id} and not done`;
  if (pending.n > 0) redirect(`/admin/admissions/${ref}?error=checks`);
  if (!(await checkLimit(user.schoolId, "students")).ok) redirect(`/admin/admissions/${ref}?error=plan_limit`);

  const { today } = await schoolClock(user.schoolId);
  const studentId = await sql.begin(async (tx) => {
    // Claim the application first so a double click or a second admin can't enrol the same child twice,
    // and number admissions under a per-school lock so two approvals at once can't collide.
    const [claimed] = await tx`update applications set status = 'approved', reviewed_by = ${user.id}, reviewed_at = now()
      where id = ${a.id} and status in ('submitted','under_review')
        and exists (select 1 from application_checks where application_id = applications.id)
        and not exists (select 1 from application_checks where application_id = applications.id and not done) returning id`;
    if (!claimed) return null;
    await tx`select pg_advisory_xact_lock(${user.schoolId}, 1001)`;
    const [section] = await tx<{ id: number }[]>`
      select se.id from sections se where se.class_id = ${a.applying_class_id}
      order by ((select count(*) from students s where s.section_id = se.id and s.status = 'active') < se.capacity) desc, (se.name = ${a.applying_section}) desc,
        (select count(*) from students s where s.section_id = se.id and s.status = 'active'), se.name limit 1`;
    const [g] = await tx<{ id: number }[]>`select id from guardians where school_id = ${user.schoolId} and replace(phone, ' ', '') = ${a.guardian_phone.replace(/ /g, "")} limit 1`;
    const guardianId =
      g?.id ??
      (await tx<{ id: number }[]>`
        insert into guardians (school_id, name, relationship, phone, email, cnic, address)
        values (${user.schoolId}, ${a.guardian_name}, ${a.guardian_relationship}, ${a.guardian_phone}, ${a.guardian_email}, ${a.guardian_cnic}, ${a.address}) returning id`)[0].id;
    const [st] = await tx<{ id: number }[]>`
      insert into students (school_id, admission_no, roll_no, full_name, gender, date_of_birth, section_id, guardian_id, address)
      values (${user.schoolId}, '', (select coalesce(max(roll_no), 0) + 1 from students where section_id = ${section?.id ?? null}),
        ${a.student_name}, ${a.gender}, ${a.date_of_birth}, ${section?.id ?? null}, ${guardianId}, ${a.address}) returning id`;
    await tx`update applications set student_id = ${st.id} where id = ${a.id}`;
    // The first invoice: this month's fees, the current term's and year's, and the one-time ones.
    const { rows: [fees], period } = await feesDue(tx, user.schoolId, today.slice(0, 7), FEE_KINDS, { studentId: st.id, classId: a.applying_class_id });
    if (fees) {
      const [inv] = await tx<{ id: number }[]>`
        insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount, discount, status)
        values (${user.schoolId}, ${st.id}, next_invoice_no(${Number(today.slice(0, 4))}), ${period}, ${today}, ${today}::date + 10, ${fees.amount}, ${fees.discount}, 'unpaid') returning id`;
      await tx`update applications set initial_invoice_id = ${inv.id} where id = ${a.id}`;
      await tx`insert into invoice_lines ${tx(invoiceLines(inv.id, fees.lines))}`;
    }
    return st.id;
  });
  if (studentId === null) redirect(`/admin/admissions/${ref}`);
  const queued = await tellApplicant(user.schoolId, a, ref, "Admission approved", `${a.student_name}'s admission has been approved. The school office will share the fee voucher and parent portal sign-in with you.`);
  await audit(user, "admission.approved", "application", ref, { student_id: studentId });
  revalidatePath("/admin/admissions");
  redirect(`/admin/admissions/${ref}?approved=1&email=${queued ? "queued" : "unavailable"}`);
}

export async function requestChanges(ref: string, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const note = String(form.get("note") ?? "").trim().slice(0, 500);
  if (note.length < 5) redirect(`/admin/admissions/${ref}?error=note`);
  const a = await load(user.schoolId, ref);
  if (!a) return;
  const [changed] = await sql`update applications set status = 'changes_requested', decision_note = ${note}, reviewed_by = ${user.id}, reviewed_at = now() where id = ${a.id} and status in ('submitted','under_review') returning id`;
  if (!changed) redirect(`/admin/admissions/${ref}`);
  const queued = await tellApplicant(user.schoolId, a, ref, "Changes needed on your application", `the school needs a few changes to ${a.student_name}'s application: ${note}`);
  await audit(user, "admission.changes_requested", "application", ref, { note });
  revalidatePath("/admin/admissions");
  redirect(`/admin/admissions/${ref}?email=${queued ? "queued" : "unavailable"}`);
}

export async function rejectApplication(ref: string, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const note = String(form.get("note") ?? "").trim().slice(0, 500);
  if (note.length < 5) redirect(`/admin/admissions/${ref}?error=note`);
  const a = await load(user.schoolId, ref);
  if (!a) return;
  const [changed] = await sql`update applications set status = 'rejected', decision_note = ${note}, reviewed_by = ${user.id}, reviewed_at = now() where id = ${a.id} and status in ('submitted','under_review') returning id`;
  if (!changed) redirect(`/admin/admissions/${ref}`);
  const queued = await tellApplicant(user.schoolId, a, ref, "Admission decision", `we are sorry, ${a.student_name}'s application was not accepted this time.${note ? ` Note from the school: ${note}` : ""}`);
  await audit(user, "admission.rejected", "application", ref, { note }, "warning");
  revalidatePath("/admin/admissions");
  redirect(`/admin/admissions/${ref}?email=${queued ? "queued" : "unavailable"}`);
}

export async function reopenApplication(ref: string) {
  const user = await requireSchoolUser(["school_admin"]);
  await sql`update applications set status = 'under_review', decision_note = '' where school_id = ${user.schoolId} and ref_no = ${ref} and status in ('changes_requested','rejected')`;
  await audit(user, "admission.reopened", "application", ref);
  revalidatePath(`/admin/admissions/${ref}`);
}
