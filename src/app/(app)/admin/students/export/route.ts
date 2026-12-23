import { bounded } from "@/lib/bounded";
import { audit, getUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { sql } from "@/lib/db";
import { parseIds } from "@/lib/ids";
import { exportStudents, readStudentFilter, type StudentExportRow } from "@/lib/queries/students";
import { todayISO } from "@/lib/format";

/** CSV of the ticked students (ids=1,2,3), or of everyone matching the directory's filters. Scoped to the admin's own school. */
export const GET = bounded(async (req: Request) => {
  const user = await getUser();
  if (!user?.schoolId || user.role !== "school_admin") return new Response("Forbidden", { status: 403 });
  const search = new URL(req.url).searchParams;
  let rows: StudentExportRow[];
  if (search.has("ids")) {
    const ids = parseIds(search.getAll("ids"));
    if (!ids.length) return new Response("Select at least one student.", { status: 400 });
    rows = await sql<StudentExportRow[]>`
      select s.id, s.admission_no, s.full_name, s.gender, s.date_of_birth::text, coalesce(c.name || se.name, '') as class_label, s.roll_no, s.status,
        s.joined_on::text as admitted_on, g.name as guardian_name, g.phone as guardian_phone, g.email as guardian_email
      from students s
      left join sections se on se.id = s.section_id
      left join classes c on c.id = se.class_id
      left join guardians g on g.id = s.guardian_id
      where s.school_id = ${user.schoolId} and s.id = any(${ids}::int[])
      order by c.grade_level nulls last, se.name, s.roll_no nulls last, s.full_name`;
  } else {
    const { filter } = await readStudentFilter(user.schoolId, Object.fromEntries(search));
    if (filter.range.error) return new Response(filter.range.error, { status: 400 });
    rows = await exportStudents(user.schoolId, filter);
  }
  await audit(user, "student.bulk_export", "student", "", { count: rows.length });
  const csv = toCsv(
    ["Admission no", "Name", "Gender", "Date of birth", "Class", "Roll no", "Status", "Guardian", "Phone", "Email", "Admission date"],
    rows.map((r) => [r.admission_no, r.full_name, r.gender, r.date_of_birth, r.class_label, r.roll_no, r.status, r.guardian_name, r.guardian_phone, r.guardian_email, r.admitted_on]),
  );
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="students-${todayISO()}.csv"`, "cache-control": "no-store" } });
});
