import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Meter } from "@/components/ui/bars";
import { ArrowLink, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FieldGrid } from "@/components/ui/field";
import { Notice } from "@/components/ui/form";
import { Ring } from "@/components/ui/ring";
import { requireSchoolUser } from "@/lib/auth";
import { date, dayMonth, pkr } from "@/lib/format";
import {
  getSiblings, getStudent, getStudentActivity, getStudentAttendance, getStudentFees, getStudentSubjectAverages,
} from "@/lib/queries/students";
import { restoreStudent, setRetentionHold } from "./archive/actions";
import { IdentityPanel } from "@/components/features/identity-panel";

export async function generateMetadata({ params }: PageProps<"/admin/students/[id]">): Promise<Metadata> {
  return { title: `Student ${(await params).id} · School Pay` };
}

export default async function StudentProfilePage({ params, searchParams }: PageProps<"/admin/students/[id]">) {
  const user = await requireSchoolUser(["school_admin"]);
  const id = Number((await params).id);
  const sp = await searchParams;
  const s = await getStudent(user.schoolId, id);
  if (!s) notFound();
  const [att, fees, subjects, activity, siblings] = await Promise.all([
    getStudentAttendance(s.id),
    getStudentFees(s.id),
    getStudentSubjectAverages(s.id),
    getStudentActivity(s.id, 5),
    s.guardian_id ? getSiblings(s.guardian_id, s.id) : Promise.resolve([]),
  ]);
  const cur = fees.current;

  return (
    <>
      <PageHeader title="Student profile" subtitle={`${s.full_name} · ${s.admission_no} · ${s.class_label}`} />
      {sp.saved && <div className="mb-4"><Notice>Student record saved.</Notice></div>}
      {sp.archived && <div className="mb-4"><Notice>Student record archived. You can restore it at any time.</Notice></div>}
      {sp.restored && <div className="mb-4"><Notice>Student record restored.</Notice></div>}
      {sp.transfer && <div className="mb-4"><Notice>Campus transfer recorded. Academic history is unchanged.</Notice></div>}
      {sp.withdrawal && <div className="mb-4"><Notice>Withdrawal recorded. The student is now marked as transferred out; history is kept.</Notice></div>}
      {s.retention_applied_at ? <div className="mb-4"><Notice>Retention applied {date(s.retention_applied_at)}. Academic and financial history is retained.</Notice></div> : <>
        {s.archived_at && <div className="mb-4"><Notice tone="amber">Archived {date(s.archived_at)}: {s.archive_reason} <form action={restoreStudent.bind(null, s.id)} className="inline"><button className="ms-2 font-bold underline">Restore</button></form></Notice></div>}
        <form className="mb-4" action={setRetentionHold.bind(null, s.id, !s.retention_hold)}>
          <button className="text-sm font-bold underline">{s.retention_hold ? "Remove retention hold" : "Place retention hold"}</button>
        </form>
      </>}

      <Card className="flex flex-wrap items-center gap-6 p-6">
        <Avatar name={s.full_name} size={96} tone="brand" />
        <div className="min-w-[220px] flex-1">
          <p className="text-[28px] font-bold text-ink">{s.full_name}</p>
          <p className="mt-1 text-[12px] text-muted">{s.class_label}{s.roll_no ? ` · Roll ${String(s.roll_no).padStart(2, "0")}` : ""} · {s.status === "active" ? "Active" : s.status}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Badge>{att.pct.toFixed(1)}% attendance</Badge>
            <Badge tone={fees.balance > 0 ? "amber" : "mint"}>{fees.balance > 0 ? `${pkr(fees.balance)} due` : "No balance due"}</Badge>
          </div>
        </div>
        <div className="min-w-[200px]">
          <p className="text-[10px] font-bold text-muted">Guardian</p>
          <p className="mt-2 text-[15px] font-bold text-ink">{s.guardian_name} · {s.guardian_relationship}</p>
          <p className="mt-2 text-[11px] text-muted">{s.guardian_phone}</p>
        </div>
        <div className="flex flex-col gap-2">
          {!s.retention_applied_at && <ButtonLink href={`/admin/students/${s.id}/edit`} variant="secondary">Edit profile</ButtonLink>}
          {s.status === "active" && <ButtonLink href={`/admin/students/${s.id}/section`} variant="ghost">Change section</ButtonLink>}
          <ButtonLink href={`/admin/documents?student=${s.id}`} variant="ghost">Issue document</ButtonLink>
          {!s.archived_at && <ButtonLink href={`/admin/students/${s.id}/transfer`} variant="ghost">Transfer or withdraw</ButtonLink>}
          {!s.archived_at && <ButtonLink href={`/admin/students/${s.id}/archive`} variant="ghost" className="text-[#a23b22]">Archive record</ButtonLink>}
        </div>
      </Card>

      <IdentityPanel studentId={s.id} schoolId={user.schoolId} sp={sp} />

      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        <Card className="p-5">
          <CardHeader title="Attendance" subtitle="Last 30 days" />
          <div className="mt-4 flex items-center gap-6">
            <Ring value={att.pct} size={128} stroke={14}>
              <span className="text-[22px] font-bold text-ink">{att.pct.toFixed(1)}%</span>
            </Ring>
            <ul className="flex flex-col gap-2 text-[12px] font-bold text-ink">
              <li>{att.present} present</li>
              <li>{att.absent} absence{att.absent === 1 ? "" : "s"}</li>
              <li>{att.late} late</li>
              {att.leave > 0 && <li>{att.leave} on leave</li>}
              <li><ArrowLink href={`/admin/attendance?section=${s.section_id ?? ""}`}>View report</ArrowLink></li>
            </ul>
          </div>
        </Card>

        <Card className="p-5">
          <CardHeader title="Fee account" />
          <div className="mt-4 flex items-center justify-between">
            <p className="text-[28px] font-bold text-ink">{pkr(fees.balance)}</p>
            {fees.nextDue && <Badge tone={fees.nextDue.status === "overdue" ? "coral" : "amber"}>DUE {dayMonth(fees.nextDue.due_on).toUpperCase()}</Badge>}
          </div>
          {cur && (
            <dl className="mt-4 text-[12px]">
              <div className="flex justify-between border-b border-line py-2"><dt className="text-muted">{cur.period} fee</dt><dd className="font-bold">{pkr(cur.amount - cur.discount + cur.fine)}</dd></div>
              <div className="flex justify-between border-b border-line py-2"><dt className="text-muted">Paid</dt><dd className="font-bold">{pkr(cur.paid)}</dd></div>
            </dl>
          )}
          <div className="mt-4 flex items-center justify-between">
            <ButtonLink href={`/admin/fees?student=${s.id}`}>Receive payment</ButtonLink>
            <ArrowLink href={`/admin/fees?student=${s.id}#ledger`}>Open ledger</ArrowLink>
          </div>
        </Card>

        <Card className="p-5">
          <CardHeader title="Academic snapshot" subtitle="Average across published and current exams" />
          <ul className="mt-4 flex flex-col gap-3">
            {subjects.slice(0, 4).map((x) => (
              <li key={x.subject_id}>
                <div className="mb-1 flex justify-between text-[12px] font-bold text-ink"><span>{x.subject}</span><span>{Math.round(x.pct)}%</span></div>
                <Meter value={x.pct} tone={x.pct < 50 ? "coral" : x.pct < 65 ? "amber" : "brand"} />
              </li>
            ))}
            {subjects.length === 0 && <li className="text-[12px] text-muted">No marks recorded yet.</li>}
          </ul>
          <ArrowLink href={`/admin/exams?student=${s.id}`} className="mt-4 inline-block">View results</ArrowLink>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="p-5">
          <CardHeader title="Recent activity" />
          <ol className="mt-4 border-l-2 border-line pl-5">
            {activity.map((a, i) => (
              <li key={i} className="relative pb-4 last:pb-0">
                <span aria-hidden className="absolute top-1 -left-[27px] size-3 rounded-full border-2 border-paper bg-brand" />
                <p className="text-[12px] font-bold text-ink">{a.text}</p>
                <p className="text-[10px] text-muted">{date(a.at)}</p>
              </li>
            ))}
          </ol>
          <div className="mt-6">
            <CardHeader title="Record" />
            <div className="mt-3">
              <FieldGrid>
                <Field label="Admission no." value={s.admission_no} />
                <Field label="Date of birth" value={date(s.date_of_birth)} />
                <Field label="Gender" value={s.gender === "female" ? "Female" : "Male"} />
                <Field label="Blood group" value={s.blood_group} />
                <Field label="Joined" value={date(s.joined_on)} />
                <Field label="Class teacher" value={s.class_teacher ?? "—"} />
                <Field label="Address" value={s.address} />
                <Field label="Biometric ID" value={s.biometric_id ?? "Not enrolled"} />
              </FieldGrid>
            </div>
          </div>
        </Card>

        <Card className="h-fit p-5">
          <CardHeader title="Guardian & family" />
          <p className="mt-4 text-[15px] font-bold text-ink">{s.guardian_name}</p>
          <p className="text-[11px] text-muted">{s.guardian_relationship} · Primary contact</p>
          <p className="mt-2 text-[12px] text-ink">{s.guardian_phone}</p>
          <p className="text-[12px] text-ink">{s.guardian_email}</p>
          <p className="mt-1 text-[11px] text-muted">CNIC {s.guardian_cnic} · {s.guardian_occupation}</p>
          {siblings.length > 0 && (
            <div className="mt-5 border-t border-line pt-4">
              <p className="text-[10px] font-bold text-muted uppercase">Linked sibling{siblings.length > 1 ? "s" : ""}</p>
              {siblings.map((sib) => (
                <a key={sib.id} href={`/admin/students/${sib.id}`} className="mt-2 block rounded-12 p-2 hover:bg-canvas">
                  <p className="text-[13px] font-bold text-ink">{sib.full_name}</p>
                  <p className="text-[11px] text-muted">{sib.class_label} · {sib.balance > 0 ? `${pkr(sib.balance)} due` : "No balance due"}</p>
                </a>
              ))}
            </div>
          )}
          <div className="mt-4"><StatusBadge status={s.status} /></div>
        </Card>
      </div>
    </>
  );
}
