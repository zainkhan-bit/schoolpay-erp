import { getUser } from "@/lib/auth";
import { sql } from "@/lib/db";

/** Download a document uploaded with an online application (school admins of that school only). */
export async function GET(_req: Request, ctx: RouteContext<"/admin/admissions/[ref]/files/[id]">) {
  const user = await getUser();
  if (!user || user.role !== "school_admin" || !user.schoolId) return new Response("Forbidden", { status: 403 });
  const { ref, id } = await ctx.params;
  const [f] = await sql<{ name: string; mime: string; data: Buffer }[]>`
    select f.name, f.mime, f.data from application_files f join applications a on a.id = f.application_id
    where f.id = ${Number(id) || 0} and a.ref_no = ${ref} and a.school_id = ${user.schoolId}`;
  if (!f) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(f.data), {
    headers: { "content-type": f.mime, "content-disposition": `inline; filename="${f.name.replace(/[^\w.\- ]/g, "_")}"`, "x-content-type-options": "nosniff", "content-security-policy": "sandbox", "cache-control": "private, no-store" },
  });
}
