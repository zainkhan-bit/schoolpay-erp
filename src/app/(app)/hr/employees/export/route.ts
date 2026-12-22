import { bounded } from "@/lib/bounded";
import { getUser } from "@/lib/auth";
import { listEmployees } from "@/lib/queries/hr";
import { toCsv } from "@/lib/csv";

export const GET = bounded(async (req: Request) => {
  const user = await getUser();
  if (!user || !user.schoolId || !["hr_officer", "school_admin"].includes(user.role)) return new Response("Forbidden", { status: 403 });
  const p = new URL(req.url).searchParams;
  const rows = await listEmployees(user.schoolId, { q: p.get("q") ?? undefined, department: p.get("department") ?? undefined, status: p.get("status") ?? undefined });
  const csv = toCsv(["Employee no", "Name", "Designation", "Department", "Status", "Joined", "Phone", "Email", "Basic salary", "Allowances"],
    rows.map((e) => [e.employee_no, e.name, e.designation, e.department, e.status, e.joined_on, e.phone, e.email, e.basic_salary, e.allowances]));
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="employees.csv"' } });
});
