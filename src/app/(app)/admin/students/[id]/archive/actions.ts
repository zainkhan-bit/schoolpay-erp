"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";

export async function archiveStudent(id: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const reason = String(form.get("reason") ?? "").trim();
  const status = String(form.get("status"));
  if (reason.length < 10) redirect(`/admin/students/${id}/archive?error=reason`);
  if (!["inactive", "transferred", "graduated"].includes(status)) redirect(`/admin/students/${id}/archive?error=status`);
  if (String(form.get("confirm")) !== "ARCHIVE") redirect(`/admin/students/${id}/archive?error=confirm`);
  const [s] = await sql<{ admission_no: string; user_id: number | null }[]>`
    update students set status = ${status}, archived_at = now(), archive_reason = ${reason}
    where id = ${id} and school_id = ${user.schoolId} and archived_at is null returning admission_no, user_id`;
  if (!s) redirect(`/admin/students/${id}`);
  await sql`delete from transport_assignments where student_id = ${id}`;
  if (s.user_id) {
    await sql`update users set status = 'disabled' where id = ${s.user_id}`;
    await sql`delete from sessions where user_id = ${s.user_id}`;
  }
  await audit(user, "student.archived", "student", s.admission_no, { reason, status }, "warning");
  revalidatePath("/admin/students");
  redirect(`/admin/students/${id}?archived=1`);
}

export async function restoreStudent(id: number) {
  const user = await requireSchoolUser(["school_admin"]);
  const [s] = await sql<{ admission_no: string; user_id: number | null }[]>`
    update students set status = 'active', archived_at = null, archive_reason = '' where id = ${id} and school_id = ${user.schoolId} and archived_at is not null and retention_applied_at is null returning admission_no, user_id`;
  if (s?.user_id) await sql`update users set status = 'active' where id = ${s.user_id}`;
  if (s) await audit(user, "student.restored", "student", s.admission_no);
  redirect(`/admin/students/${id}?restored=1`);
}

export async function setRetentionHold(id: number, hold: boolean) {
  const user = await requireSchoolUser(["school_admin"]);
  const [updated] = await sql`update students set retention_hold = ${hold}
    where id = ${id} and school_id = ${user.schoolId} and retention_applied_at is null
    returning id`;
  if (updated) await audit(user, hold ? "student.retention_hold_added" : "student.retention_hold_removed", "student", id);
  redirect(`/admin/students/${id}`);
}
