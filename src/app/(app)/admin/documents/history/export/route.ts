import { bounded } from "@/lib/bounded";
import { getUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { DOC_KINDS } from "@/lib/documents";
import { listDocuments } from "@/lib/queries/documents";

export const GET = bounded(async (req: Request) => {
  const user = await getUser();
  if (!user?.schoolId || user.role !== "school_admin") return new Response("Forbidden", { status: 403 });
  const p = new URL(req.url).searchParams;
  const g = (k: string) => p.get(k) || undefined;
  const rows = await listDocuments(user.schoolId, { q: g("q"), kind: g("kind"), status: g("status"), from: g("from"), to: g("to"), limit: 5000 });
  const csv = toCsv(["Serial", "Type", "Issued to", "Reference", "Status", "Issued at", "Issued by", "Verify code", "Revoke reason"],
    rows.map((d) => [d.serial_no, DOC_KINDS[d.kind], d.holder, d.ref, d.status, d.issued_at, d.issued_by, d.verify_code, d.revoke_reason]));
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="document-register.csv"' } });
});
