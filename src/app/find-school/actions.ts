"use server";

import { redirect } from "next/navigation";
import { sql } from "@/lib/db";

/** Look up a school by its code (slug) and continue to sign in with it shown. */
export async function findSchool(form: FormData) {
  const code = String(form.get("code") ?? "").trim().toLowerCase().replace(/\s+/g, "-");
  if (code.length < 2) redirect("/find-school?error=empty");
  const [s] = await sql<{ slug: string }[]>`select slug from schools where (slug = ${code} or lower(name) = ${code.replace(/-/g, " ")}) and status <> 'suspended'`;
  if (!s) redirect(`/find-school?error=notfound&code=${encodeURIComponent(code)}`);
  redirect(`/login?school=${s.slug}`);
}
