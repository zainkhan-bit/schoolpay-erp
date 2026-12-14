"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { SCOPES } from "@/lib/permissions";
import { ROLE_GRANTS } from "@/lib/permission-policy";



export async function savePermissions(role: string, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  if (!Object.hasOwn(ROLE_GRANTS, role)) redirect("/admin/roles?error=locked");
  const editable = ROLE_GRANTS[role];
  const scope = String(form.get("scope"));
  if (!(scope in SCOPES) || (role === "teacher" ? scope === "all" : scope !== "all")) redirect(`/admin/roles?role=${role}&error=scope`);
  const granted = new Set(form.getAll("perm").map(String).filter((p) => editable.includes(p)));
  const before = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${user.schoolId}, 2071)`;
    const rows = await tx<{ permission: string }[]>`select permission from role_permissions where school_id = ${user.schoolId} and role = ${role}::user_role and allowed`;
    for (const permission of editable) {
      await tx`insert into role_permissions (school_id, role, permission, allowed)
        values (${user.schoolId}, ${role}::user_role, ${permission}, ${granted.has(permission)})
        on conflict (school_id, role, permission) do update set allowed = excluded.allowed`;
    }
    await tx`insert into school_settings (school_id, key, value)
      values (${user.schoolId}, 'role_scopes', ${sql.json({ [role]: scope })})
      on conflict (school_id, key) do update set value = school_settings.value || excluded.value, updated_at = now()`;
    return rows.filter((row) => editable.includes(row.permission));
  });
  const had = new Set(before.map((b) => b.permission));
  const added = [...granted].filter((p) => !had.has(p));
  const removed = [...had].filter((p) => !granted.has(p));
  await audit(user, "roles.permissions_saved", "role", role, { added, removed, scope }, added.length ? "warning" : "info");
  revalidatePath("/admin/roles");
  redirect(`/admin/roles?role=${role}&saved=1`);
}
