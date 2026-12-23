import "server-only";
import { sql } from "../db";

export async function getHrStats(schoolId: number) {
  const [k] = await sql<{ employees: number; teaching: number; active: number; on_leave: number; present: number; marked: number; probation: number; docs_due: number; pending_leave: number }[]>`
    select count(*)::int as employees,
      count(*) filter (where designation ilike '%teacher%' or designation ilike 'head of%')::int as teaching,
      count(*) filter (where status = 'active')::int as active,
      count(*) filter (where status = 'on_leave')::int as on_leave,
      (select count(*) from staff_attendance sa where sa.school_id = ${schoolId} and sa.on_date = current_date and sa.status in ('present','late'))::int as present,
      (select count(*) from staff_attendance sa where sa.school_id = ${schoolId} and sa.on_date = current_date)::int as marked,
      count(*) filter (where status <> 'resigned' and joined_on > current_date - 180)::int as probation,
      count(*) filter (where status <> 'resigned' and (cnic = '' or phone = '' or email = ''))::int as docs_due,
      (select count(*) from leave_requests where school_id = ${schoolId} and status = 'pending')::int as pending_leave
    from employees where school_id = ${schoolId} and status <> 'resigned'`;
  return k;
}

export type EmployeeRow = { id: number; employee_no: string; name: string; designation: string; department: string; status: string; joined_on: string; basic_salary: number; allowances: number; phone: string; email: string; cnic: string; user_id: number | null; probation: boolean };

export async function listEmployees(schoolId: number, opts: { q?: string; department?: string; status?: string } = {}) {
  const q = opts.q ? `%${opts.q}%` : null;
  return sql<EmployeeRow[]>`
    select id, employee_no, name, designation, department, status, joined_on::text, basic_salary, allowances, phone, email, cnic, user_id, joined_on > current_date - 180 as probation
    from employees where school_id = ${schoolId}
      ${q ? sql`and (name ilike ${q} or employee_no ilike ${q} or designation ilike ${q})` : sql``}
      ${opts.department ? sql`and department = ${opts.department}` : sql``}
      ${opts.status ? sql`and status = ${opts.status}` : sql`and status <> 'resigned'`}
    order by name`;
}

export async function listDepartments(schoolId: number) {
  return (await sql<{ department: string }[]>`select distinct department from employees where school_id = ${schoolId} order by 1`).map((d) => d.department);
}

export async function getEmployee(schoolId: number, id: number) {
  const [e] = await sql<EmployeeRow[]>`
    select id, employee_no, name, designation, department, status, joined_on::text, basic_salary, allowances, phone, email, cnic, user_id, joined_on > current_date - 180 as probation
    from employees where school_id = ${schoolId} and id = ${id}`;
  return e;
}

export async function getEmployeeAttendance(employeeId: number) {
  const [a] = await sql<{ days: number; present: number; late: number; absent: number; leave: number }[]>`
    select count(*)::int as days, count(*) filter (where status = 'present')::int as present, count(*) filter (where status = 'late')::int as late,
      count(*) filter (where status = 'absent')::int as absent, count(*) filter (where status = 'leave')::int as leave
    from staff_attendance where employee_id = ${employeeId} and on_date > current_date - 60`;
  return a;
}

export type Run = { id: number; period: string; status: string; paid_on: string | null; employees: number; gross: number; deductions: number; net: number; approved: number; pending: number; held: number; approved_net: number };

export async function listRuns(schoolId: number) {
  return sql<Run[]>`
    select r.id, r.period, r.status, r.paid_on::text,
      count(p.*)::int as employees, coalesce(sum(p.basic + p.allowances), 0) as gross, coalesce(sum(p.deductions), 0) as deductions, coalesce(sum(p.net), 0) as net,
      count(*) filter (where p.status = 'paid' or (p.status = 'pending' and r.status <> 'draft'))::int as approved,
      count(*) filter (where p.status = 'pending')::int as pending, count(*) filter (where p.status = 'held')::int as held,
      coalesce(sum(p.net) filter (where p.status <> 'held'), 0) as approved_net
    from payroll_runs r left join payslips p on p.run_id = r.id
    where r.school_id = ${schoolId} group by r.id order by r.created_at desc, r.id desc`;
}

export type SlipRow = { id: number; employee_id: number; name: string; employee_no: string; designation: string; department: string; basic: number; allowances: number; deductions: number; net: number; status: string; on_leave: boolean; absences: number };

export async function getRunSlips(runId: number, q?: string) {
  const like = q ? `%${q}%` : null;
  return sql<SlipRow[]>`
    select p.id, e.id as employee_id, e.name, e.employee_no, e.designation, e.department, p.basic, p.allowances, p.deductions, p.net, p.status,
      e.status = 'on_leave' as on_leave, p.absence_days as absences
    from payslips p join employees e on e.id = p.employee_id where p.run_id = ${runId}
      ${like ? sql`and (e.name ilike ${like} or e.employee_no ilike ${like})` : sql``}
    order by (p.status = 'held') desc, e.name`;
}

export async function getPayslip(id: number) {
  const [s] = await sql<(SlipRow & { tax: number; absence_deduction: number; period: string; run_status: string; paid_on: string | null; school_id: number; school: string; user_id: number | null; cnic: string; joined_on: string })[]>`
    select p.id, e.id as employee_id, e.name, e.employee_no, e.designation, e.department, p.basic, p.allowances, p.deductions, p.net, p.status, false as on_leave, p.absence_days as absences, p.tax::float, p.absence_deduction::float,
      r.period, r.status as run_status, coalesce(p.paid_on, case when p.status = 'paid' then r.paid_on end)::text as paid_on, r.school_id, sc.name as school, e.user_id, e.cnic, e.joined_on::text
    from payslips p join payroll_runs r on r.id = p.run_id join employees e on e.id = p.employee_id join schools sc on sc.id = r.school_id
    where p.id = ${id}`;
  return s;
}

export type LeaveRow = { id: number; employee_id: number; name: string; designation: string; kind: string; from_date: string; to_date: string; days: number; reason: string; status: string; decided_by: string | null; created_at: string };

export async function listLeave(schoolId: number, status?: string) {
  return sql<LeaveRow[]>`
    select l.id, e.id as employee_id, e.name, e.designation, l.kind, l.from_date::text, l.to_date::text, (l.to_date - l.from_date + 1)::int as days, l.reason, l.status, u.name as decided_by, l.created_at::text
    from leave_requests l join employees e on e.id = l.employee_id left join users u on u.id = l.decided_by
    where l.school_id = ${schoolId} ${status ? sql`and l.status = ${status}` : sql``}
    order by (l.status = 'pending') desc, l.from_date desc limit 200`;
}

export async function getStaffRegister(schoolId: number, onDate: string) {
  return sql<{ id: number; name: string; designation: string; department: string; status: string | null; check_in: string | null; source: string | null }[]>`
    select e.id, e.name, e.designation, e.department, sa.status, to_char(sa.check_in, 'HH24:MI') as check_in, sa.source
    from employees e left join staff_attendance sa on sa.employee_id = e.id and sa.on_date = ${onDate}
    where e.school_id = ${schoolId} and e.status <> 'resigned' order by e.department, e.name`;
}
