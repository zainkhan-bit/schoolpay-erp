import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Avatar } from "@/components/ui/avatar";
import { StatusBadge } from "@/components/ui/badge";
import { ArrowLink, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { FilterBar, filterHref, FilterSelect, rangeChip, rangeParams, yearOptions } from "@/components/ui/filter-bar";
import { SelectAllStudents, StudentBulkBar } from "@/components/features/student-bulk-bar";
import { STUDENT_BULK_FORM as BULK_FORM } from "@/lib/ids";
import { Ring } from "@/components/ui/ring";
import { requireSchoolUser } from "@/lib/auth";
import { ago, date, num, pkr } from "@/lib/format";
import {
  ENROLLMENT_STATUSES, enrollmentTrackingStart, getStudent, getStudentActivity, getStudentAttendance, getStudentFees, getStudentSummary, listStudents,
  readStudentFilter, STUDENT_DATES, STUDENT_STATUSES,
} from "@/lib/queries/students";
import { idParam, pageParam } from "@/lib/school-filters";

export const metadata: Metadata = { title: "Students · School Pay" };
const PATH = "/admin/students";

export default async function StudentsPage({ searchParams }: PageProps<"/admin/students">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const { filter: f, classes, sections } = await readStudentFilter(user.schoolId, sp);
  const [summary, list, tracked] = await Promise.all([
    getStudentSummary(user.schoolId, f.range.today), listStudents(user.schoolId, f, { page: pageParam(sp) }),
    f.range.year ? enrollmentTrackingStart(user.schoolId) : null,
  ]);
  const selectedId = idParam(sp, "id") ?? list.rows[0]?.id;
  const selected = selectedId ? await getStudent(user.schoolId, selectedId) : null;
  const [att, fees, activity] = selected
    ? await Promise.all([getStudentAttendance(selected.id), getStudentFees(selected.id), getStudentActivity(selected.id, 2)])
    : [null, null, []];
  const { year } = f.range;
  const params = { q: f.q, class: f.classId, section: f.sectionId, status: f.status, gender: f.gender, fees: f.overdue ? "overdue" : undefined, basis: f.basis === "admission" ? undefined : f.basis, ...rangeParams(f.range) };
  const rowHref = (id: number) => filterHref(PATH, { ...params, page: list.page, id });
  const statuses = year ? ENROLLMENT_STATUSES : STUDENT_STATUSES;
  const dateLabel = STUDENT_DATES.find(([k]) => k === f.basis)![1];
  const showDate = f.range.range.key !== "all" || f.basis === "enrollment";
  const noHistory = Boolean(year && !list.total && tracked && year.ends_on < tracked);

  return (
    <>
      <PageHeader title="Students" subtitle={`${num(summary.active)} active students across ${summary.sections} sections`} />

      <Card className="flex flex-wrap items-center gap-x-10 gap-y-4 px-5 py-5">
        {[
          [num(summary.active), "Active students"],
          [String(summary.sections), "Sections"],
          [num(summary.absent_today), "Absent today"],
          [num(summary.overdue), "Overdue fee accounts"],
        ].map(([v, l]) => (
          <div key={l} className="min-w-[140px]">
            <p className="text-[28px] font-bold text-ink">{v}</p>
            <p className="text-[11px] text-muted">{l}</p>
          </div>
        ))}
        <div className="ml-auto flex gap-2">
          <ButtonLink href="/admin/students/import" variant="secondary">Bulk import</ButtonLink>
          <ButtonLink href="/admin/students/new">Add student</ButtonLink>
        </div>
      </Card>

      <div className="mt-5 grid gap-4 xl:grid-cols-[minmax(0,1fr)_286px]">
        <Card className="p-5">
          <CardHeader title="Student directory" subtitle="Search, filter and open the complete record" action={list.total > 0 ? <a href={filterHref(`${PATH}/export`, params)} download className="text-[11px] font-bold whitespace-nowrap text-brand hover:underline">Export list (CSV)</a> : undefined} />
          <FilterBar path={PATH} params={params} filter={f.range} rangeLabel="Date range" total={list.total} noun={["student", "students"]}
            search={{ value: f.q, label: "Search", placeholder: "Search name, admission no., guardian or phone…" }}
            note={year ? `Class, roll number and status are from each student's ${year.name} enrollment.` : undefined}
            chips={[
              f.q && { label: `“${f.q}”`, keys: ["q"] },
              year && { label: year.name, keys: ["year", "status"] },
              f.classId && { label: classes.find((c) => c.id === f.classId)!.name, keys: ["class", "section"] },
              f.sectionId && { label: `Section ${sections.find((x) => x.id === f.sectionId)!.label}`, keys: ["section"] },
              f.status && { label: f.status === "all" ? "Any status" : statuses.find(([k]) => k === f.status)![1], keys: ["status"] },
              f.gender && { label: f.gender === "female" ? "Girls" : "Boys", keys: ["gender"] },
              f.overdue && { label: "Overdue fees", keys: ["fees"] },
              rangeChip(f.range, dateLabel),
            ]}>
            <FilterSelect label="Academic year" name="year" value={year?.id} options={yearOptions(f.range.years, "Current records")} />
            <FilterSelect label="Class" name="class" value={f.classId} options={[["", "All classes"], ...classes.map((c) => [c.id, c.name] as const)]} width="w-[130px]" />
            <FilterSelect label="Section" name="section" value={f.sectionId} options={[["", "All sections"], ...sections.filter((x) => !f.classId || x.class_id === f.classId).map((x) => [x.id, x.label] as const)]} width="w-[130px]" />
            <FilterSelect label="Status" name="status" value={f.status === "active" && !year ? undefined : f.status} options={year ? [["", "Any status"], ...statuses] : [["", "Active"], ...statuses.filter(([k]) => k !== "active"), ["all", "Any status"]]} width="w-[130px]" />
            <FilterSelect label="Gender" name="gender" value={f.gender} options={[["", "Everyone"], ["female", "Girls"], ["male", "Boys"]]} width="w-[120px]" />
            <FilterSelect label="Fees" name="fees" value={f.overdue ? "overdue" : undefined} options={[["", "Any fee status"], ["overdue", "Overdue fees"]]} width="w-[140px]" />
            <FilterSelect label="Dates refer to" name="basis" value={f.basis} options={STUDENT_DATES} />
          </FilterBar>
          <StudentBulkBar />

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-[12px]">
              <thead>
                <tr className="border-b border-line text-left text-[10px] font-bold text-muted uppercase">
                  <th scope="col" className="w-8 pl-3"><SelectAllStudents /></th>
                  <th scope="col" className="px-3 py-3">Admission</th>
                  <th scope="col" className="px-3 py-3">Student</th>
                  <th scope="col" className="px-3 py-3">Class</th>
                  {showDate && <th scope="col" className="px-3 py-3">{f.basis === "admission" ? "Admitted" : "Enrolled"}</th>}
                  <th scope="col" className="px-3 py-3">Guardian</th>
                  <th scope="col" className="px-3 py-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.length === 0 && (
                  <tr><td colSpan={showDate ? 7 : 6} className="px-3 py-10 text-center text-muted">
                    {f.range.error ? "Fix the date range to see students."
                      : noHistory ? `Classes were not recorded per year in ${year!.name}. Year by year history starts on ${date(tracked)}.` : "No students match these filters."}
                  </td></tr>
                )}
                {list.rows.map((s) => {
                  const active = s.id === selected?.id;
                  return (
                    <tr key={s.id} className={`border-b border-line last:border-0 ${active ? "bg-mint/50" : "hover:bg-canvas"}`}>
                      <td className="pl-3"><input type="checkbox" name="ids" value={s.id} form={BULK_FORM} aria-label={`Select ${s.full_name}`} className="size-4 accent-brand" /></td>
                      <td className="h-14 px-3 font-bold text-muted">{s.admission_no}</td>
                      <td className="px-3">
                        <Link href={rowHref(s.id)} scroll={false} className="flex items-center gap-2 font-bold text-ink hover:text-brand" aria-current={active ? "true" : undefined}>
                          <Avatar name={s.full_name} size={28} />
                          {s.full_name}
                        </Link>
                      </td>
                      <td className="px-3">{s.class_label}{s.roll_no ? ` · Roll ${String(s.roll_no).padStart(2, "0")}` : ""}</td>
                      {showDate && <td className="px-3 whitespace-nowrap">{date(f.basis === "admission" ? s.admitted_on : s.enrolled_on)}</td>}
                      <td className="px-3">{s.guardian_name ?? "—"}</td>
                      <td className="px-3"><StatusBadge status={s.status} label={s.status === "upcoming" ? "Starts later" : undefined} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager page={list.page} pageSize={list.pageSize} total={list.total} params={params} path={PATH} />
        </Card>

        <Card className="h-fit p-5" aria-label="Student preview">
          {selected && att && fees ? (
            <>
              <Avatar name={selected.full_name} size={72} />
              <p className="mt-4 text-[20px] font-bold text-ink">{selected.full_name}</p>
              <p className="mt-1 text-[12px] text-muted">{selected.class_label}{selected.roll_no ? ` · Roll ${String(selected.roll_no).padStart(2, "0")}` : ""}</p>
              <div className="mt-3 flex items-center justify-between">
                <StatusBadge status={selected.status} />
                <Ring value={att.pct} size={64} stroke={7} label={`${att.pct.toFixed(1)}% attendance`}>
                  <span className="text-[11px] font-bold text-ink">{att.pct.toFixed(1)}%</span>
                </Ring>
              </div>
              <dl className="mt-4 text-[12px]">
                <div className="flex justify-between border-b border-line py-3"><dt className="text-muted">Fee balance</dt><dd className="font-bold text-ink">{pkr(fees.balance)}</dd></div>
                <div className="flex justify-between border-b border-line py-3"><dt className="text-muted">Guardian</dt><dd className="font-bold text-ink">{selected.guardian_name ?? "—"}</dd></div>
              </dl>
              <p className="mt-4 text-[12px] font-bold text-ink">Recent activity</p>
              <ul className="mt-2 flex flex-col gap-3">
                {activity.map((a, i) => (
                  <li key={i}>
                    <p className="text-[12px] font-bold text-ink">{a.text}</p>
                    <p className="text-[10px] text-muted">{ago(a.at)}</p>
                  </li>
                ))}
              </ul>
              <ButtonLink href={`/admin/students/${selected.id}`} className="mt-5 w-full">Open full profile</ButtonLink>
              <ArrowLink href={`/admin/fees?student=${selected.id}`} className="mt-3 block text-center">Receive payment</ArrowLink>
            </>
          ) : (
            <p className="text-[12px] text-muted">Select a student to preview.</p>
          )}
        </Card>
      </div>
    </>
  );
}
