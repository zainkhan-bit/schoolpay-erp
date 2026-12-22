import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";

/** The proof a family attached to a transfer, for staff of the same school only. Always a download, never shown as a page. */
export async function GET(_: Request, { params }: RouteContext<"/accountant/reconciliation/proof/[id]">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const [f] = await sql<{ name: string; type: string; data: Buffer }[]>`select name, type, data from payment_proofs where intent_id = ${(await params).id} and school_id = ${user.schoolId}`;
  if (!f) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(f.data), { headers: {
    "content-type": f.type, "content-disposition": `attachment; filename="proof"; filename*=UTF-8''${encodeURIComponent(f.name)}`, "x-content-type-options": "nosniff", "cache-control": "private, no-store",
  } });
}
