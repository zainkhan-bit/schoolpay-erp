import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Avatar } from "@/components/ui/avatar";
import { StatusBadge } from "@/components/ui/badge";
import { ArrowLink, Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/form";
import { Pager } from "@/components/ui/pager";
import { FilterForm } from "@/components/ui/filter-form";
import { SelectAllStudents, StudentBulkBar } from "@/components/features/student-bulk-bar";
import { STUDENT_BULK_FORM as BULK_FORM } from "@/lib/ids";
import { Ring } from "@/components/ui/ring";
import { requireSchoolUser } from "@/lib/auth";
import { ago, num, pkr } from "@/lib/format";
import {
  getStudent, getStudentActivity, getStudentAttendance, getStudentFees, getStudentSummary, listClasses, listStudents,
} from "@/lib/queries/students";

export const metadata: Metadata = { title: "Students · School Pay" };

export default async function StudentsPage({ searchParams }: PageProps<"/admin/students">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : undefined;
  const classId = sp.class ? Number(sp.class) : undefined;
  const status = typeof sp.status === "string" && sp.status ? sp.status : undefined;
  const gender = sp.gender === "female" || sp.gender === "male" ? sp.gender : undefined;
  const overdue = sp.fees === "overdue";
  const page = Number(sp.page ?? 1);

  const [summary, list, classes] = await Promise.all([
    getStudentSummary(user.schoolId),
    listStudents(user.schoolId, { q, classId, status, gender, overdue, page }),
    listClasses(user.schoolId),
  ]);
  const selectedId = sp.id ? Number(sp.id) : list.rows[0]?.id;
  const selected = selectedId ? await getStudent(user.schoolId, selectedId) : null;
  const [att, fees, activity] = selected
    ? await Promise.all([getStudentAttendance(selected.id), getStudentFees(selected.id), getStudentActivity(selected.id, 2)])
    : [null, null, []];
  const params = { q, class: classId ? String(classId) : undefined, status, gender, fees: overdue ? "overdue" : undefined, page: String(list.page) };
  const without = (key: keyof typeof params) => `/admin/students?${new URLSearchParams(Object.entries({ ...params, [key]: undefined, page: undefined }).filter(([, v]) => v) as [string, string][])}`;
  const chips = [
    q && { key: "q" as const, label: `“${q}”` },
    classId && { key: "class" as const, label: classes.find((c) => c.id === classId)?.name ?? "Class" },
    status && { key: "status" as const, label: status[0].toUpperCase() + status.slice(1) },
    gender && { key: "gender" as const, label: gender === "female" ? "Girls" : "Boys" },
    overdue && { key: "fees" as const, label: "Overdue fees" },
  ].filter(Boolean) as { key: keyof typeof params; label: string }[];
  const rowHref = (id: number) => `/admin/students?${new URLSearchParams(Object.entries({ ...params, id: String(id) }).filter(([, v]) => v) as [string, string][])}`;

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
          <CardHeader title="Student directory" subtitle="Search, filter and open the complete record" />
          <FilterForm action="/admin/students" className="mt-4 flex flex-wrap gap-2">
            <label className="sr-only" htmlFor="q">Search records</label>
            <Input id="q" name="q" defaultValue={q} placeholder="Search name, admission no., guardian or phone…" className="max-w-[400px] flex-1" />
            <label className="sr-only" htmlFor="class">Class</label>
            <Select id="class" name="class" defaultValue={classId ?? ""} className="w-[150px]">
              <option value="">All classes</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            <label className="sr-only" htmlFor="status">Status</label>
            <Select id="status" name="status" defaultValue={status ?? ""} className="w-[140px]">
              <option value="">Active</option>
              <option value="inactive">Inactive</option>
              <option value="transferred">Transferred</option>
              <option value="graduated">Graduated</option>
            </Select>
            <label className="sr-only" htmlFor="gender">Gender</label>
            <Select id="gender" name="gender" defaultValue={gender ?? ""} className="w-[120px]">
              <option value="">Everyone</option>
              <option value="female">Girls</option>
              <option value="male">Boys</option>
            </Select>
            <label className="sr-only" htmlFor="fees">Fees</label>
            <Select id="fees" name="fees" defaultValue={overdue ? "overdue" : ""} className="w-[150px]">
              <option value="">Any fee status</option>
              <option value="overdue">Overdue fees</option>
            </Select>
            <Button type="submit" variant="secondary">Filter</Button>
          </FilterForm>
          {chips.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]" aria-label="Active filters">
              <span className="text-muted">{num(list.total)} {list.total === 1 ? "match" : "matches"} for</span>
              {chips.map((c) => (
                <Link key={c.key} href={without(c.key)} scroll={false} replace className="inline-flex items-center gap-1 rounded-full bg-mint px-3 py-1 font-bold text-brand hover:bg-line" aria-label={`Remove filter ${c.label}`}>
                  {c.label} <span aria-hidden>×</span>
                </Link>
              ))}
              <Link href="/admin/students" scroll={false} replace className="font-bold text-muted hover:text-brand">Clear all</Link>
            </div>
          )}
          <StudentBulkBar />

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-[12px]">
              <thead>
                <tr className="border-b border-line text-left text-[10px] font-bold text-muted uppercase">
                  <th scope="col" className="w-8 pl-3"><SelectAllStudents /></th>
                  <th scope="col" className="px-3 py-3">Admission</th>
                  <th scope="col" className="px-3 py-3">Student</th>
                  <th scope="col" className="px-3 py-3">Class</th>
                  <th scope="col" className="px-3 py-3">Guardian</th>
                  <th scope="col" className="px-3 py-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.length === 0 && (
                  <tr><td colSpan={6} className="px-3 py-10 text-center text-muted">No students match these filters.</td></tr>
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
                      <td className="px-3">{s.guardian_name ?? "—"}</td>
                      <td className="px-3"><StatusBadge status={s.status} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager page={list.page} pageSize={list.pageSize} total={list.total} params={params} path="/admin/students" />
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
