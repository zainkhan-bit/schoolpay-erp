import { audit, getUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { sql } from "@/lib/db";
import { parseIds } from "@/lib/ids";

/** Bulk action: CSV of the selected students (ids=1,2,3), scoped to the admin's own school. */
export async function GET(req: Request) {
  const user = await getUser();
  if (!user?.schoolId || user.role !== "school_admin") return new Response("Forbidden", { status: 403 });
  const ids = parseIds(new URL(req.url).searchParams.getAll("ids"));
  if (!ids.length) return new Response("Select at least one student.", { status: 400 });
  const rows = await sql<{ admission_no: string; full_name: string; gender: string; date_of_birth: string | null; class_label: string; roll_no: number | null; status: string; guardian_name: string | null; guardian_phone: string | null; guardian_email: string | null }[]>`
    select s.admission_no, s.full_name, s.gender, s.date_of_birth::text, coalesce(c.name || se.name, '') as class_label, s.roll_no, s.status,
      g.name as guardian_name, g.phone as guardian_phone, g.email as guardian_email
    from students s
    left join sections se on se.id = s.section_id
    left join classes c on c.id = se.class_id
    left join guardians g on g.id = s.guardian_id
    where s.school_id = ${user.schoolId} and s.id = any(${ids}::int[])
    order by c.grade_level nulls last, se.name, s.roll_no nulls last, s.full_name`;
  await audit(user, "student.bulk_export", "student", "", { count: rows.length });
  const csv = toCsv(
    ["Admission no", "Name", "Gender", "Date of birth", "Class", "Roll no", "Status", "Guardian", "Phone", "Email"],
    rows.map((r) => [r.admission_no, r.full_name, r.gender, r.date_of_birth, r.class_label, r.roll_no, r.status, r.guardian_name, r.guardian_phone, r.guardian_email]),
  );
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="students-${new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" } });
}
