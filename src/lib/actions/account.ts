"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser, requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { allowedCampuses } from "@/lib/queries/context";

export async function saveLanguage(form: FormData) {
  const user = await requireUser();
  const locale = String(form.get("locale"));
  if (!["en", "ur"].includes(locale)) redirect("/account/language?error=1");
  await sql`update users set locale = ${locale} where id = ${user.id}`;
  await audit(user, "account.language_saved", "user", user.id, { locale });
  revalidatePath("/", "layout");
  redirect("/account/language?saved=1");
}

export async function switchCampus(form: FormData) {
  const user = await requireSchoolUser();
  const id = Number(form.get("campus"));
  const campuses = await allowedCampuses(user.id, user.schoolId);
  if (!campuses.some((c) => c.id === id)) redirect("/account/campus?error=1");
  (await cookies()).set("sp_campus", String(id), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 365 * 86400 });
  await audit(user, "account.campus_switched", "campus", id);
  revalidatePath("/", "layout");
  redirect("/account/campus?saved=1");
}

/** Mark the first-time guidance as seen. */
export async function finishWelcome() {
  const user = await requireUser();
  await sql`update users set onboarded_at = now() where id = ${user.id} and onboarded_at is null`;
  const { roleConfig } = await import("@/lib/roles");
  redirect(roleConfig[user.role].home);
}
