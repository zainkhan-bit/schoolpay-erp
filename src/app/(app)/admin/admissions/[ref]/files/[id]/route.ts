import { getUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { fileResponse } from "@/lib/uploads";
import type { UploadStatus } from "@/lib/upload-rules";

/** Download a document uploaded with an online application (school admins of that school only). */
export async function GET(_req: Request, ctx: RouteContext<"/admin/admissions/[ref]/files/[id]">) {
  const user = await getUser();
  if (!user || user.role !== "school_admin" || !user.schoolId) return new Response("Forbidden", { status: 403 });
  const { ref, id } = await ctx.params;
  const [f] = await sql<{ name: string; mime: string; data: Buffer | null; status: UploadStatus | null }[]>`
    select f.name, f.mime, d.data, u.status from application_files f join applications a on a.id = f.application_id left join uploads u on u.id = f.upload_id left join upload_files d on d.upload_id = u.id
    where f.id = ${Number(id) || 0} and a.ref_no = ${ref} and a.school_id = ${user.schoolId}`;
  return fileResponse(f, { "content-type": f?.mime, "content-disposition": `inline; filename="${f?.name.replace(/[^\w.\- ]/g, "_")}"`, "content-security-policy": "sandbox" });
}
