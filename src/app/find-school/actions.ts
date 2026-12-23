"use server";

import { redirect } from "next/navigation";
import { asPublic, sql } from "@/lib/db";
import { limitByIp } from "@/lib/rate-limit";

/** Look up a school by its code (slug) and continue to sign in with it shown. */
export async function findSchool(form: FormData) {
  const code = String(form.get("code") ?? "").trim().toLowerCase().replace(/\s+/g, "-");
  if (code.length < 2) redirect("/find-school?error=empty");
  if (!(await asPublic(() => limitByIp("find-school", 60, 900)))) redirect("/find-school?error=rate");
  const [s] = await asPublic(() => sql<{ slug: string }[]>`select slug from schools where (slug = ${code} or lower(name) = ${code.replace(/-/g, " ")}) and status <> 'suspended'`);
  if (!s) redirect(`/find-school?error=notfound&code=${encodeURIComponent(code)}`);
  redirect(`/login?school=${s.slug}`);
}
