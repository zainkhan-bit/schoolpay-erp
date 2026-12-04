import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { DataTable } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime } from "@/lib/format";
import { DAY_NAMES } from "@/lib/queries/timetable";

export const metadata: Metadata = { title: "Timetable conflicts · School Pay" };
type Clash = { kind: "teacher" | "room"; day: number; period: number; who: string; slots: { id: number; section_id: number; label: string }[] };
const link = "text-[11px] font-bold text-brand hover:underline";

export default async function ConflictsPage({ searchParams }: PageProps<"/admin/timetable/conflicts">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const show = sp.show === "teacher" || sp.show === "room" || sp.show === "unallocated" ? sp.show : "all";
  const clashes = await sql<Clash[]>`
    select 'teacher' as kind, ts.day_of_week as day, ts.period, e.name as who,
      json_agg(json_build_object('id', ts.id, 'section_id', se.id, 'label', c.name || se.name) order by se.id) as slots
    from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id join employees e on e.id = ts.teacher_id
    where c.school_id = ${user.schoolId} group by ts.day_of_week, ts.period, e.id, e.name having count(*) > 1
    union all
    select 'room', ts.day_of_week, ts.period, ts.room,
      json_agg(json_build_object('id', ts.id, 'section_id', se.id, 'label', c.name || se.name) order by se.id)
    from timetable_slots ts join sections se on se.id = ts.section_id join classes c on c.id = se.class_id
    where c.school_id = ${user.schoolId} and ts.room <> '' group by ts.day_of_week, ts.period, ts.room having count(*) > 1
    order by 2, 3 limit 200`;
  const unallocated = await sql<{ section_id: number; label: string; subject: string; teacher: string | null; wanted: number; placed: number }[]>`
    select se.id as section_id, c.name || se.name as label, su.name as subject, e.name as teacher, ss.periods_per_week as wanted,
      (select count(*)::int from timetable_slots ts where ts.section_id = se.id and ts.subject_id = ss.subject_id) as placed
    from section_subjects ss join sections se on se.id = ss.section_id join classes c on c.id = se.class_id join subjects su on su.id = ss.subject_id
    left join employees e on e.id = ss.teacher_id
    where c.school_id = ${user.schoolId}
      and (ss.teacher_id is null or (select count(*) from timetable_slots ts where ts.section_id = se.id and ts.subject_id = ss.subject_id) < ss.periods_per_week)
    order by c.grade_level, se.name, su.name limit 200`;
  const teacher = clashes.filter((c) => c.kind === "teacher");
  const room = clashes.filter((c) => c.kind === "room");
  const list = show === "teacher" ? teacher : show === "room" ? room : clashes;
  const [{ checked }] = await sql<{ checked: string }[]>`select now()::text as checked`;
  const edit = (c: Clash, s: Clash["slots"][number]) => `/admin/timetable?view=class&section=${s.section_id}&day=${c.day}&edit=${s.id}`;

  return (
    <>
      <PageHeader title="Timetable conflicts" subtitle={`Teacher and room double-bookings and periods that still need placing · checked ${dateTime(checked)}`}
        actions={<><ButtonLink href="/admin/timetable/conflicts" variant="secondary" size="sm">Revalidate</ButtonLink><ButtonLink href="/admin/timetable/wizard?step=4" size="sm">Regenerate a section</ButtonLink></>} />
      <StatGrid>
        <StatCard label="Teacher clashes" value={teacher.length} note={teacher.length ? "Same teacher, two classes" : "None"} tone={teacher.length ? "coral" : "brand"} />
        <StatCard label="Room clashes" value={room.length} note={room.length ? "Room double-booked" : "None"} tone={room.length ? "coral" : "brand"} />
        <StatCard label="Unallocated" value={unallocated.length} note="Subjects short of periods or teacher" tone={unallocated.length ? "amber" : "brand"} />
        <StatCard label="Status" value={clashes.length + unallocated.length ? "Needs work" : "Ready"} note={clashes.length ? "Fix clashes before publishing" : "Can be published"} tone="blue" />
      </StatGrid>
      <div className="mt-6"><Tabs current={show} items={[
        { label: "All clashes", value: "all", href: "/admin/timetable/conflicts", count: clashes.length },
        { label: "Teacher", value: "teacher", href: "/admin/timetable/conflicts?show=teacher", count: teacher.length },
        { label: "Room", value: "room", href: "/admin/timetable/conflicts?show=room", count: room.length },
        { label: "Unallocated periods", value: "unallocated", href: "/admin/timetable/conflicts?show=unallocated", count: unallocated.length },
      ]} /></div>
      {show !== "unallocated" ? (
        <Card className="mt-4 p-6">
          <CardHeader title="Clashes" subtitle="Open a period to move it or change its teacher or room" />
          <div className="mt-4"><DataTable rows={list} rowKey={(r) => `${r.kind}-${r.day}-${r.period}-${r.who}`} empty="No clashes. Every teacher and room is booked once per period." columns={[
            { key: "k", header: "Type", cell: (r) => <Badge tone={r.kind === "teacher" ? "coral" : "amber"}>{r.kind === "teacher" ? "Teacher" : "Room"}</Badge> },
            { key: "w", header: "Who", cell: (r) => <span className="font-bold">{r.who}</span> },
            { key: "t", header: "When", cell: (r) => `${DAY_NAMES[r.day]} · period ${r.period}` },
            { key: "s", header: "Sections", cell: (r) => <span className="flex flex-wrap gap-3">{r.slots.map((s) => <Link key={s.id} href={edit(r, s)} className={link}>{s.label} · edit</Link>)}</span> },
          ]} /></div>
        </Card>
      ) : (
        <Card className="mt-4 p-6">
          <CardHeader title="Unallocated periods" subtitle="Subjects without a teacher, or with fewer periods placed than allocated" />
          <div className="mt-4"><DataTable rows={unallocated} rowKey={(r) => `${r.section_id}-${r.subject}`} empty="Every subject has a teacher and all its periods placed." columns={[
            { key: "s", header: "Section", cell: (r) => <span className="font-bold">{r.label}</span> },
            { key: "u", header: "Subject", cell: (r) => r.subject },
            { key: "t", header: "Teacher", cell: (r) => r.teacher ?? <Badge tone="coral">No teacher</Badge> },
            { key: "p", header: "Placed", cell: (r) => `${r.placed} of ${r.wanted}`, align: "right" },
            { key: "a", header: "", cell: (r) => <span className="flex gap-3">{!r.teacher && <Link href="/admin/academics" className={link}>Assign teacher</Link>}<Link href={`/admin/timetable/wizard?step=4&section=${r.section_id}`} className={link}>Regenerate</Link></span> },
          ]} /></div>
        </Card>
      )}
    </>
  );
}
