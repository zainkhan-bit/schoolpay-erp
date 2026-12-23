import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { fileResponse } from "@/lib/uploads";
import type { UploadStatus } from "@/lib/upload-rules";

/** The proof a family attached to a transfer, for staff of the same school only. Always a download, never shown as a page. */
export async function GET(_: Request, { params }: RouteContext<"/accountant/reconciliation/proof/[id]">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const [f] = await sql<{ name: string; type: string; data: Buffer | null; status: UploadStatus | null }[]>`select p.name, p.type, d.data, u.status from payment_proofs p left join uploads u on u.id = p.upload_id left join upload_files d on d.upload_id = u.id where p.intent_id = ${(await params).id} and p.school_id = ${user.schoolId}`;
  return fileResponse(f, { "content-type": f?.type, "content-disposition": `attachment; filename="proof"; filename*=UTF-8''${encodeURIComponent(f?.name ?? "")}` });
}
