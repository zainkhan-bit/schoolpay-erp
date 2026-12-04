"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ALL_PERMISSIONS, SCOPES } from "@/lib/permissions";
import { saveSetting } from "@/lib/settings";

const EDITABLE = ["teacher", "accountant", "hr_officer", "librarian", "transport_manager"];

export async function savePermissions(role: string, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  if (!EDITABLE.includes(role)) redirect("/admin/roles?error=locked");
  const scope = String(form.get("scope"));
  if (!(scope in SCOPES)) redirect(`/admin/roles?role=${role}&error=scope`);
  const granted = new Set(form.getAll("perm").map(String).filter((p) => ALL_PERMISSIONS.includes(p)));
  if (granted.has("settings.manage") && form.get("confirm_settings") !== "on") redirect(`/admin/roles?role=${role}&error=settings`);
  const before = await sql<{ permission: string }[]>`select permission from role_permissions where school_id = ${user.schoolId} and role = ${role}::user_role and allowed`;
  for (const p of ALL_PERMISSIONS) {
    await sql`insert into role_permissions (school_id, role, permission, allowed) values (${user.schoolId}, ${role}::user_role, ${p}, ${granted.has(p)})
      on conflict (school_id, role, permission) do update set allowed = excluded.allowed`;
  }
  const [cur] = await sql<{ value: Record<string, string> }[]>`select value from school_settings where school_id = ${user.schoolId} and key = 'role_scopes'`;
  await saveSetting(user.schoolId, "role_scopes", { ...(cur?.value ?? {}), [role]: scope });
  const had = new Set(before.map((b) => b.permission));
  const added = [...granted].filter((p) => !had.has(p));
  const removed = [...had].filter((p) => !granted.has(p));
  await audit(user, "roles.permissions_saved", "role", role, { added, removed, scope }, added.length ? "warning" : "info");
  revalidatePath("/admin/roles");
  redirect(`/admin/roles?role=${role}&saved=1`);
}
