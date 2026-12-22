import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SectionMoveForm } from "@/components/features/section-move-form";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date } from "@/lib/format";
import { currentPlacement, datedSections, sectionPlaces } from "@/lib/placement";
import { schoolClock } from "@/lib/school-filters";

export const metadata: Metadata = { title: "Change section · School Pay" };

export default async function ChangeSectionPage({ params }: PageProps<"/admin/students/[id]/section">) {
  const user = await requireSchoolUser(["school_admin"]);
  const id = Number((await params).id);
  const now = Number.isInteger(id) && id > 0 && id < 2 ** 31 ? await currentPlacement(sql, user.schoolId, id) : null;
  if (!now) notFound();
  const [places, history, { today }] = await Promise.all([now.class_id ? sectionPlaces(sql, user.schoolId, now.class_id) : Promise.resolve([]), datedSections(user.schoolId, id), schoolClock(user.schoolId)]);
  const others = places.filter((p) => p.id !== now.section_id);
  const ready = now.status === "active" && now.enrollment_status === "active" && now.section_id !== null;
  return (
    <>
      <PageHeader title="Change section" subtitle={`${now.student} · ${now.label ?? "No class"}${now.year ? ` · ${now.year}` : ""}`} actions={<ButtonLink href={`/admin/students/${id}`} variant="secondary" size="sm">Student record</ButtonLink>} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-6">
          <CardHeader title="Move to another section of the same class" subtitle="Attendance, fees and results already recorded stay with the student and with the old section’s dates" />
          <div className="mt-4">
            {!ready ? <p className="text-[12px] text-muted">{now.year ? "Only an active student enrolled in the current academic year can change section." : "Set up the current academic year first."}</p>
              : others.length === 0 ? <p className="text-[12px] text-muted">This class has no other section. <Link href="/admin/academics" className="font-bold text-brand underline">Add a section</Link> first.</p>
              : <SectionMoveForm studentId={id} from={{ id: now.section_id!, label: now.label! }} today={today} since={now.since ?? today} sections={others.map((p) => ({ id: p.id, label: p.label, free: p.capacity - p.students }))} />}
          </div>
          <p className="mt-4 text-[11px] text-muted">To change the class for next year, use <Link href="/admin/promotions" className="font-bold text-brand underline">Promotions</Link>.</p>
        </Card>
        <Card className="p-5">
          <CardHeader title="Sections by date" />
          <ul className="mt-3 divide-y divide-line text-[12px]">{history.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span className="text-ink"><b>{h.label ?? "No class"}</b>{h.roll_no ? `, roll ${h.roll_no}` : ""}<span className="block text-muted">{h.year}</span></span>
              <span className="text-right text-muted">{h.ends_on ? `${date(h.starts_on)} to ${date(h.ends_on)}` : <>{date(h.starts_on)} <Badge>Now</Badge></>}</span></li>))}</ul>
        </Card>
      </div>
    </>
  );
}
