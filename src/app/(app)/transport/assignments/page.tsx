import type { Metadata } from "next";
import { BuilderLayout, StudentPicker } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { Tabs } from "@/components/ui/tabs";
import { assignStudent, unassignStudent } from "@/lib/actions/transport";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { todayISO } from "@/lib/format";
import { listRoutes } from "@/lib/queries/transport";
import { ConfirmButton } from "@/components/ui/confirm-button";

export const metadata: Metadata = { title: "Student assignments · School Pay" };
const ERR: Record<string, string> = { student: "Choose a student from the list.", stop: "Choose a pickup stop on this route.", starts_on: "Choose the effective date.", consent: "Confirm the guardian's transport consent.", contact: "The guardian has no phone number on file. Update the student record first.", capacity: "This route is full. Tick “Allow over capacity” to assign anyway, or add a vehicle." };

export default async function Assignments({ searchParams }: PageProps<"/transport/assignments">) {
  const user = await requireSchoolUser(["transport_manager", "school_admin"]);
  const sp = await searchParams;
  const studentsQ = sql<{ admission_no: string; full_name: string; label: string }[]>`
    select s.admission_no, s.full_name, c.name || se.name || coalesce(' · on ' || (select code from routes where id = a.route_id), '') as label
    from students s join sections se on se.id = s.section_id join classes c on c.id = se.class_id left join transport_assignments a on a.student_id = s.id
    where s.school_id = ${user.schoolId} and s.status = 'active' order by s.full_name`.execute(); // starts now, alongside the routes query
  const routes = await listRoutes(user.schoolId);
  const r = routes.find((x) => x.id === Number(sp.route)) ?? routes[0];
  if (!r) return <><PageHeader title="Student assignments" /><Notice tone="amber">Create a route first.</Notice></>;
  const ridersQ = sql<{ id: number; full_name: string; admission_no: string; label: string; stop: string | null; drop: string | null; guardian: string | null; phone: string | null; starts_on: string }[]>`
    select s.id, s.full_name, s.admission_no, coalesce(c.name || se.name, '') as label, st.name as stop, ds.name as drop, g.name as guardian, g.phone, a.starts_on::text
    from transport_assignments a join students s on s.id = a.student_id left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
    left join route_stops st on st.id = a.stop_id left join route_stops ds on ds.id = a.drop_stop_id left join guardians g on g.id = s.guardian_id
    where a.route_id = ${r.id} and s.status = 'active' order by st.sort nulls last, s.full_name`;
  const [riders, students] = await Promise.all([ridersQ, studentsQ]);
  const full = r.students >= r.capacity;
  return (
    <>
      <PageHeader title="Student assignments" subtitle={`${r.code} · ${r.name} · ${r.students}/${r.capacity} seats`} />
      <div className="mb-4"><Tabs current={String(r.id)} items={routes.map((x) => ({ label: `${x.code} · ${x.students}/${x.capacity}`, value: String(x.id), href: `/transport/assignments?route=${x.id}` }))} /></div>
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.assigned && <div className="mb-4"><Notice>Student assigned and guardian notified.</Notice></div>}
      {sp.removed && <div className="mb-4"><Notice>Student removed from the route.</Notice></div>}
      <form action={assignStudent}>
        <input type="hidden" name="route_id" value={r.id} />
        <BuilderLayout
          summary={[["Route", `${r.code} · ${r.name}`], ["Seats free", Math.max(0, r.capacity - r.students)], ["Vehicle", r.vehicle ?? "Not assigned"]]}
          steps={[{ label: "Check capacity", done: !full }, { label: "Confirm consent", done: false }, { label: "Notify guardian", done: Boolean(sp.assigned) }, { label: "Effective date", done: false }]}
          actions={<><ButtonLink href="/transport" variant="secondary">Cancel</ButtonLink><Button>Assign student</Button></>}
        >
          <Card className="p-6">
            <CardHeader title="Assign a student" subtitle={full ? "This route is at capacity" : "Review the information before saving."} />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Student" name="student"><StudentPicker students={students} defaultValue={typeof sp.student === "string" ? sp.student : undefined} /></FormField>
              <FormField label="Effective date" name="starts_on"><Input id="starts_on" name="starts_on" type="date" defaultValue={todayISO()} /></FormField>
              <FormField label="Pickup stop" name="stop_id"><Select id="stop_id" name="stop_id">{r.stops.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.pickup_time}</option>)}</Select></FormField>
              <FormField label="Drop-off" name="drop_stop_id"><Select id="drop_stop_id" name="drop_stop_id"><option value="">Same as pickup</option>{r.stops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></FormField>
              <label className="flex items-start gap-2 text-[12px] text-muted sm:col-span-2"><input type="checkbox" name="consent" className="mt-[2px]" /> The guardian has signed the transport consent form and pickup authorisation.</label>
              {full && <label className="flex items-center gap-2 text-[12px] font-bold text-[#a23b22] sm:col-span-2"><input type="checkbox" name="override" /> Allow over capacity</label>}
            </div>
          </Card>
        </BuilderLayout>
      </form>
      <Card className="mt-6 p-6">
        <CardHeader title="Riders" subtitle={`${riders.length} students on ${r.code}`} />
        <ul className="mt-4 divide-y divide-line">
          {riders.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[13px]">
              <div><p className="font-bold text-ink">{s.full_name} <span className="font-normal text-muted">· {s.admission_no} · {s.label}</span></p><p className="text-[12px] text-muted">Pickup {s.stop ?? "—"}{s.drop ? ` · drop ${s.drop}` : ""} · {s.guardian} {s.phone}</p></div>
              <form action={unassignStudent.bind(null, s.id, r.id)}><ConfirmButton title={`Remove ${s.full_name} from this route?`} body="The student will no longer be on this route’s pickup list." confirmLabel="Remove">Remove</ConfirmButton></form>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
