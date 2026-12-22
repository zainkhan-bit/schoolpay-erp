"use server";

import { revalidatePath } from "next/cache";
import { audit, requireSchoolUser } from "@/lib/auth";
import { moveSection } from "@/lib/placement";

export type MoveState = { ok?: string; error?: string; confirm?: string } | undefined;

export async function moveStudentSection(studentId: number, fromSectionId: number, _prev: MoveState, form: FormData): Promise<MoveState> {
  const user = await requireSchoolUser(["school_admin"]);
  const sectionId = Number(form.get("section_id"));
  if (!Number.isInteger(sectionId) || sectionId <= 0) return { error: "Choose the new section." };
  const effectiveOn = String(form.get("effective_on") ?? ""), reason = String(form.get("reason") ?? "").slice(0, 500);
  const r = await moveSection({ schoolId: user.schoolId, actorId: user.id, studentId, fromSectionId, sectionId, effectiveOn, reason, acknowledged: form.get("ack") === "on" });
  if (!r.ok) return { error: r.message, confirm: r.confirm };
  if (r.changed) {
    await audit(user, "student.section_changed", "student", studentId, { from: fromSectionId, to: sectionId, effectiveOn, reason }, "warning");
    for (const p of ["/admin/students", "/admin/academics", "/admin/attendance", "/teacher", "/admin/promotions"]) revalidatePath(p, "layout");
  }
  return { ok: r.message };
}
