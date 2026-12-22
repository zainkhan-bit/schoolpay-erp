import "server-only";
import { sql } from "./db";
import { idParam, readRange, sectionOn, timeIn, type Fragment, type RangeFilter, type SearchParams } from "./school-filters";

export type ReportFilters = { from: string; to: string; /** The school's day and time zone. */ today: string; timezone: string; yearId?: number; classId?: number; teacherId?: number; ownRecords?: boolean };
export type ReportResult = { columns: string[]; rows: (string | number | null)[][]; summary: [string, string | number][] };
export type ReportDef = { key: string; title: string; detail: string; roles: string[]; classFilter: boolean; /** What the date range is compared with. */ dates: string; run: (schoolId: number, f: ReportFilters) => Promise<ReportResult> };

const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "—");
const assigned = (f: ReportFilters, subjectSpecific = false) => f.teacherId ? sql`and exists (
  select 1 from employees t where t.user_id = ${f.teacherId} and t.school_id = c.school_id and (
    ${subjectSpecific ? sql`false` : sql`se.id in (select x.id from sections x join classes xc on xc.id = x.class_id join employees xt on xt.user_id = ${f.teacherId} and xt.school_id = xc.school_id where acts_for_section(xt.id, x.id, ${f.today}))`}
    or exists (select 1 from section_subjects ss where ss.section_id = se.id and ss.teacher_id = t.id
      ${subjectSpecific ? sql`and ss.subject_id = m.subject_id` : sql``})
  ))` : sql``;
const times = (col: Fragment, f: ReportFilters) => timeIn(col, { ...f, none: false });
const cls = (f: ReportFilters) => (f.classId ? sql`and c.id = ${f.classId}` : sql``);

export const REPORTS: ReportDef[] = [
  {
    key: "attendance", title: "Attendance summary", detail: "Daily and monthly by class", roles: ["school_admin", "teacher"], classFilter: true, dates: "attendance date",
    async run(schoolId, f) {
      const rows = await sql<{ label: string; days: number; marks: number; present: number; late: number; absent: number; leave: number }[]>`
        select c.name || se.name as label, count(distinct a.on_date)::int as days, count(a.*)::int as marks,
          count(*) filter (where a.status = 'present')::int as present, count(*) filter (where a.status = 'late')::int as late,
          count(*) filter (where a.status = 'absent')::int as absent, count(*) filter (where a.status = 'leave')::int as leave
        from attendance a join students s on s.id = a.student_id join sections se on se.id = ${sectionOn(sql`s.id`, sql`a.on_date`, sql`s.section_id`)} join classes c on c.id = se.class_id
        where a.school_id = ${schoolId} and a.on_date between ${f.from} and ${f.to} ${cls(f)} ${assigned(f)}
          ${f.ownRecords ? sql`and a.marked_by = ${f.teacherId ?? null}` : sql``}
        group by c.grade_level, se.name, c.name order by c.grade_level, se.name`;
      const t = rows.reduce((a, r) => ({ marks: a.marks + r.marks, present: a.present + r.present + r.late, absent: a.absent + r.absent }), { marks: 0, present: 0, absent: 0 });
      return {
        columns: ["Section", "School days", "Present", "Late", "Absent", "Leave", "Attendance %"],
        rows: rows.map((r) => [r.label, r.days, r.present, r.late, r.absent, r.leave, pct(r.present + r.late, r.marks)]),
        summary: [["Attendance", pct(t.present, t.marks)], ["Absences", t.absent], ["Sections", rows.length]],
      };
    },
  },
  {
    key: "fees", title: "Fee collection", detail: "Collected, overdue and cashier", roles: ["school_admin", "accountant"], classFilter: true, dates: "invoice issue date (cashier totals use the payment date)",
    async run(schoolId, f) {
      const rows = await sql<{ label: string; invoiced: number; collected: number; outstanding: number; overdue: number; invoices: number }[]>`
        select c.name as label, coalesce(sum(i.amount - i.discount + i.fine), 0) as invoiced, coalesce(sum(i.paid), 0) as collected,
          coalesce(sum(i.amount - i.discount + i.fine - i.paid), 0) as outstanding,
          coalesce(sum(i.amount - i.discount + i.fine - i.paid) filter (where i.due_on < ${f.today}::date and i.status <> 'paid'), 0) as overdue, count(*)::int as invoices
        from invoices i join students s on s.id = i.student_id join sections se on se.id = ${sectionOn(sql`s.id`, sql`i.issued_on`, sql`s.section_id`)} join classes c on c.id = se.class_id
        where i.school_id = ${schoolId} and i.status <> 'void' and i.issued_on between ${f.from} and ${f.to} ${cls(f)}
        group by c.id order by c.grade_level`;
      const cashiers = await sql<{ name: string; total: number; n: number }[]>`
        select coalesce(u.name, 'Online') as name, sum(p.amount) as total, count(*)::int as n from payments p left join users u on u.id = p.received_by
        where p.school_id = ${schoolId} and p.status = 'completed' ${times(sql`p.received_at`, f)} group by 1 order by 2 desc`;
      const t = rows.reduce((a, r) => ({ inv: a.inv + r.invoiced, col: a.col + r.collected, od: a.od + r.overdue }), { inv: 0, col: 0, od: 0 });
      return {
        columns: ["Class", "Invoices", "Invoiced (PKR)", "Collected (PKR)", "Outstanding (PKR)", "Overdue (PKR)", "Recovery"],
        rows: rows.map((r) => [r.label, r.invoices, r.invoiced, r.collected, r.outstanding, r.overdue, pct(r.collected, r.invoiced)]),
        summary: [["Recovery", pct(t.col, t.inv)], ["Collected", `PKR ${Math.round(t.col).toLocaleString("en-PK")}`], ["Overdue", `PKR ${Math.round(t.od).toLocaleString("en-PK")}`], ...cashiers.slice(0, 3).map((c) => [`Cashier · ${c.name}`, `PKR ${Math.round(c.total).toLocaleString("en-PK")} (${c.n})`] as [string, string])],
      };
    },
  },
  {
    key: "admissions", title: "Admissions funnel", detail: "Application to enrollment", roles: ["school_admin"], classFilter: true, dates: "application date",
    async run(schoolId, f) {
      const rows = await sql<{ label: string; total: number; review: number; changes: number; approved: number; rejected: number; online: number }[]>`
        select coalesce(c.name, 'Unassigned') as label, count(*)::int as total, count(*) filter (where a.status in ('submitted','under_review'))::int as review,
          count(*) filter (where a.status = 'changes_requested')::int as changes, count(*) filter (where a.status = 'approved')::int as approved,
          count(*) filter (where a.status = 'rejected')::int as rejected, count(*) filter (where a.source = 'online')::int as online
        from applications a left join classes c on c.id = a.applying_class_id
        where a.school_id = ${schoolId} ${times(sql`a.submitted_at`, f)} ${f.classId ? sql`and c.id = ${f.classId}` : sql``}
        group by c.grade_level, c.name order by c.grade_level nulls last`;
      const t = rows.reduce((a, r) => ({ total: a.total + r.total, approved: a.approved + r.approved }), { total: 0, approved: 0 });
      return {
        columns: ["Class", "Applications", "In review", "Changes requested", "Enrolled", "Rejected", "Online", "Conversion"],
        rows: rows.map((r) => [r.label, r.total, r.review, r.changes, r.approved, r.rejected, r.online, pct(r.approved, r.total)]),
        summary: [["Applications", t.total], ["Enrolled", t.approved], ["Conversion", pct(t.approved, t.total)]],
      };
    },
  },
  {
    key: "exams", title: "Exam performance", detail: "Grade and subject trends", roles: ["school_admin", "teacher"], classFilter: true, dates: "exam start date",
    async run(schoolId, f) {
      const rows = await sql<{ exam: string; label: string; subject: string; entered: number; avg: number | null; high: number | null; fail: number }[]>`
        select e.name as exam, c.name as label, su.name as subject, count(m.marks)::int as entered, round(avg(m.marks / m.max_marks * 100), 1) as avg,
          max(m.marks) as high, count(*) filter (where m.marks / m.max_marks < 0.4)::int as fail
        from exam_marks m join exams e on e.id = m.exam_id join exam_roster s on s.exam_id = e.id and s.student_id = m.student_id join sections se on se.id = s.section_id
        join classes c on c.id = se.class_id join subjects su on su.id = m.subject_id
        where e.school_id = ${schoolId} and e.starts_on between ${f.from} and ${f.to} ${cls(f)} ${assigned(f, true)}
          ${f.ownRecords ? sql`and m.entered_by = ${f.teacherId ?? null}` : sql``}
        group by e.id, c.id, su.id order by e.starts_on desc, c.grade_level, su.name`;
      const avg = rows.filter((r) => r.avg != null);
      return {
        columns: ["Exam", "Class", "Subject", "Marks entered", "Average %", "Highest", "Below 40%"],
        rows: rows.map((r) => [r.exam, r.label, r.subject, r.entered, r.avg, r.high, r.fail]),
        summary: [["Average", avg.length ? `${(avg.reduce((a, r) => a + Number(r.avg), 0) / avg.length).toFixed(1)}%` : "—"], ["Below 40%", rows.reduce((a, r) => a + r.fail, 0)], ["Subject sheets", rows.length]],
      };
    },
  },
  {
    key: "staff-attendance", title: "Staff attendance", detail: "Department and employee", roles: ["school_admin", "hr_officer"], classFilter: false, dates: "attendance date",
    async run(schoolId, f) {
      const rows = await sql<{ name: string; department: string; days: number; present: number; late: number; absent: number; leave: number }[]>`
        select e.name, e.department, count(sa.*)::int as days, count(*) filter (where sa.status = 'present')::int as present, count(*) filter (where sa.status = 'late')::int as late,
          count(*) filter (where sa.status = 'absent')::int as absent, count(*) filter (where sa.status = 'leave')::int as leave
        from employees e left join staff_attendance sa on sa.employee_id = e.id and sa.on_date between ${f.from} and ${f.to}
        where e.school_id = ${schoolId} and e.status <> 'resigned' group by e.id order by e.department, e.name`;
      const t = rows.reduce((a, r) => ({ d: a.d + r.days, p: a.p + r.present + r.late, ab: a.ab + r.absent }), { d: 0, p: 0, ab: 0 });
      return {
        columns: ["Employee", "Department", "Days", "Present", "Late", "Absent", "Leave", "Attendance %"],
        rows: rows.map((r) => [r.name, r.department, r.days, r.present, r.late, r.absent, r.leave, pct(r.present + r.late, r.days - r.leave)]),
        summary: [["Attendance", pct(t.p, t.d)], ["Absences", t.ab], ["Employees", rows.length]],
      };
    },
  },
  {
    key: "audit", title: "Audit activity", detail: "Sensitive actions by user", roles: ["school_admin"], classFilter: false, dates: "date of the action",
    async run(schoolId, f) {
      const rows = await sql<{ at: string; user: string | null; action: string; entity: string; entity_id: string; severity: string; ip: string }[]>`
        select to_char(l.created_at at time zone ${f.timezone}, 'YYYY-MM-DD HH24:MI') as at, u.name as user, l.action, l.entity, l.entity_id, l.severity, l.ip
        from audit_log l left join users u on u.id = l.user_id
        where l.school_id = ${schoolId} ${times(sql`l.created_at`, f)} order by l.created_at desc limit 2000`;
      return {
        columns: ["When", "User", "Action", "Record", "Severity", "IP"],
        rows: rows.map((r) => [r.at, r.user ?? "Public / system", r.action, `${r.entity} ${r.entity_id}`.trim(), r.severity, r.ip]),
        summary: [["Events", rows.length], ["Warnings", rows.filter((r) => r.severity !== "info").length], ["Users", new Set(rows.map((r) => r.user)).size]],
      };
    },
  },
];

export const reportFor = (key: string) => REPORTS.find((r) => r.key === key);

/**
 * Report filters from the URL: a preset, custom dates or bare from/to dates, optionally within one academic year.
 * Reports compare with both ends, so "All time" is sent as limits nothing can fall outside.
 */
export async function readReportFilters(schoolId: number, sp: SearchParams): Promise<{ filters: ReportFilters; range: RangeFilter }> {
  const range = await readRange(schoolId, sp, "this_month");
  return { range, filters: { from: range.from ?? "1900-01-01", to: range.to ?? "2199-12-31", today: range.today, timezone: range.timezone, yearId: range.year?.id, classId: idParam(sp, "class") } };
}
