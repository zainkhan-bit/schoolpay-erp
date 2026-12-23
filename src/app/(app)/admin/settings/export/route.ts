import { bounded } from "@/lib/bounded";
import { NextResponse } from "next/server";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";

export const GET = bounded(async () => {
  const user = await requireSchoolUser(["school_admin"]);
  const settings = await sql<{ key: string; value: unknown; updated_at: string }[]>`select key, value, updated_at::text from school_settings where school_id = ${user.schoolId} order by key`;
  const permissions = await sql`select role::text, permission, allowed from role_permissions where school_id = ${user.schoolId} order by role, permission`;
  const templates = await sql`select key, name, channel, subject, body, enabled from notification_templates where school_id = ${user.schoolId} order by key`;
  await audit(user, "settings.exported", "school_settings", user.schoolId);
  const body = JSON.stringify({ exportedAt: new Date().toISOString(), settings: Object.fromEntries(settings.map((s) => [s.key, s.value])), permissions, templates }, null, 2);
  return new NextResponse(body, { headers: { "content-type": "application/json", "content-disposition": `attachment; filename="school-settings.json"` } });
});
