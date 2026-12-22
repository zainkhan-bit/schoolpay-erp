import { bounded } from "@/lib/bounded";
import { requirePermission } from "@/lib/permissions";
import { audit, requireSchoolUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { sql } from "@/lib/db";

export const GET = bounded(async (req: Request) => {
  const user = await requireSchoolUser(["transport_manager", "school_admin"]);
  await requirePermission(user, "transport.manage");
  const id = Number(new URL(req.url).searchParams.get("trip"));
  const [t] = await sql<{ id: number; code: string; direction: string; trip_date: string; reg_no: string }[]>`select t.id, r.code, t.direction, t.trip_date::text, v.reg_no from trips t join routes r on r.id = t.route_id join vehicles v on v.id = t.vehicle_id where t.id = ${id} and t.school_id = ${user.schoolId}`;
  if (!t) return new Response("Not found", { status: 404 });
  const rows = await sql<{ full_name: string; admission_no: string; stop: string | null; status: string | null; note: string | null; at: string | null }[]>`
    select s.full_name, s.admission_no, st.name as stop, b.status, b.note, to_char(b.at at time zone 'Asia/Karachi', 'HH24:MI') as at
    from transport_assignments a join students s on s.id = a.student_id join trips t on t.id = ${id} and t.route_id = a.route_id
    left join route_stops st on st.id = a.stop_id left join trip_boardings b on b.trip_id = ${id} and b.student_id = s.id order by st.sort, s.full_name`;
  await audit(user, "export.trip_log", "trip", id);
  const csv = toCsv(["Trip", "Date", "Vehicle", "Student", "Admission no", "Stop", "Status", "Time", "Note"], rows.map((r) => [`${t.code} ${t.direction}`, t.trip_date, t.reg_no, r.full_name, r.admission_no, r.stop ?? "", r.status ?? "not marked", r.at ?? "", r.note ?? ""]));
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="trip-${t.code}-${t.trip_date}-${t.direction}.csv"` } });
});
