"use server";

import { redirect } from "next/navigation";
import { audit, requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";

export async function approveStagedRestore(id: number, form: FormData) {
  const actor = await requireUser(["super_admin"]);
  if (form.get("confirm") !== "on" || !Number.isSafeInteger(id)) redirect("/platform/backups?error=confirm");
  const [request] = await sql<{ school_id: number }[]>`
    update restore_requests r set status='approved', approved_by=${actor.id}, approved_at=now()
    from tenant_backups b where r.id=${id} and r.status='pending' and r.requested_by is distinct from ${actor.id}
      and r.backup_id=b.id and r.school_id=b.school_id and b.status='verified' returning r.school_id`;
  if (!request) redirect("/platform/backups?error=unavailable");
  await audit({ id: actor.id, schoolId: request.school_id }, "tenant.staging_restore_approved", "restore_request", id);
  redirect("/platform/backups?approved=1");
}
