import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getGrant } from "./grant";

export const metadata: Metadata = { title: "Coordinator · School Pay" };

export default async function CoordinatorHome() {
  const user = await requireSchoolUser(["coordinator"]);
  const g = await getGrant(user.id);
  const campus = g.campus_id;
  const [k] = await sql<{ students: number; present: number; marked: number; complaints: number; qr: number }[]>`
    select
      (select count(*)::int from students s where s.school_id = ${user.schoolId} and s.status = 'active' ${campus ? sql`and s.campus_id = ${campus}` : sql``}) as students,
      (select count(*)::int from attendance a join students s on s.id = a.student_id where a.school_id = ${user.schoolId} and a.on_date = current_date and a.status in ('present','late') ${campus ? sql`and s.campus_id = ${campus}` : sql``}) as present,
      (select count(*)::int from attendance a join students s on s.id = a.student_id where a.school_id = ${user.schoolId} and a.on_date = current_date ${campus ? sql`and s.campus_id = ${campus}` : sql``}) as marked,
      (select count(*)::int from complaints where school_id = ${user.schoolId} and status <> 'resolved') as complaints,
      (select count(*)::int from qr_sessions where school_id = ${user.schoolId} and status = 'active' and expires_at > now() ${campus ? sql`and campus_id = ${campus}` : sql``}) as qr`;
  const ops = [
    { label: "Students", on: g.students, href: "/coordinator/students", note: "View campus students and their classes" },
    { label: "Staff attendance & QR", on: g.staff, href: "/coordinator/qr", note: "Generate the gate QR and watch check-ins" },
    { label: "Complaints", on: g.students || g.staff, href: "/coordinator/complaints", note: "Review and resolve complaints" },
    { label: "Finance", on: g.finance, href: null, note: "Fee operations stay with the accounts office" },
    { label: "Credentials", on: g.credentials, href: null, note: "Login resets stay with the school admin" },
  ];
  return (
    <>
      <PageHeader title={`Welcome, ${user.name.split(" ")[0]}`} subtitle={`Campus coordinator · ${g.campus ?? "All campuses"}`} />
      {!g.students && !g.staff && <div className="mb-4"><Notice tone="amber">The school admin has not granted you any operations yet. Ask them to update your coordinator access.</Notice></div>}
      <StatGrid>
        <StatCard label="Campus students" value={k.students.toLocaleString()} note={g.campus ?? "All campuses"} />
        <StatCard label="Present today" value={k.marked ? `${Math.round((k.present / k.marked) * 100)}%` : "—"} note={`${k.marked} marked so far`} tone="blue" />
        <StatCard label="Open complaints" value={k.complaints} note="Awaiting review" tone={k.complaints ? "coral" : "brand"} />
        <StatCard label="Active QR codes" value={k.qr} note="Staff check-in" tone="amber" />
      </StatGrid>
      <Card className="mt-6 p-6">
        <CardHeader title="Assigned operations" subtitle="Set by the school admin under Coordinators" />
        <ul className="mt-4 divide-y divide-line">
          {ops.map((o) => (
            <li key={o.label} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[12px]">
              <span><span className="font-bold text-ink">{o.label}</span><br /><span className="text-muted">{o.note}</span></span>
              <span className="flex items-center gap-3">
                <Badge tone={o.on ? "mint" : "gray"}>{o.on ? "Granted" : "Not granted"}</Badge>
                {o.on && o.href && <ButtonLink href={o.href} size="sm" variant="secondary">Open</ButtonLink>}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
