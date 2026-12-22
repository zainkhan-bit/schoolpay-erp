import { bounded } from "@/lib/bounded";
import { NextResponse } from "next/server";
import { audit, requireUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { sql } from "@/lib/db";
import { listTenants } from "@/lib/queries/platform";

export const GET = bounded(async (_: Request, { params }: RouteContext<"/platform/schools/[id]/report">) => {
  const user = await requireUser(["super_admin"]);
  const id = Number((await params).id);
  const t = (await listTenants()).find((x) => x.id === id);
  if (!t) return new NextResponse("Not found", { status: 404 });
  const invoices = await sql<{ invoice_no: string; period: string; amount: number; status: string; paid_on: string | null }[]>`select invoice_no, period, amount::float, status, paid_on::text from platform_invoices where school_id = ${id} order by issued_on desc`;
  const rows: unknown[][] = [
    ["School", t.name], ["City", t.city], ["Status", t.status], ["Plan", t.plan], ["Subscription", t.sub_status], ["Renews", t.renews_on],
    ["Students", t.students], ["Staff users", t.staff], ["Sync", t.sync_status], ["Last sign-in", t.last_login], [],
    ["Invoice", "Period", "Amount", "Status", "Paid on"], ...invoices.map((i) => [i.invoice_no, i.period, i.amount, i.status, i.paid_on]),
  ];
  await audit({ id: user.id, schoolId: id }, "tenant.report_downloaded", "school", id);
  return new NextResponse(toCsv(["Field", "Value"], rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="tenant-${id}-report.csv"` } });
});
