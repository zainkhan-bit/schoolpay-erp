"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, createToken, hashPassword, requireSchoolUser } from "@/lib/auth";
import { randomBytes } from "node:crypto";
import { requirePermission } from "@/lib/permissions";
import { sql } from "@/lib/db";
import { ensureInstitutionalEmail } from "@/lib/identity";
import { checkLimit } from "@/lib/subscription";
import { emailInvite } from "@/lib/mailer";
import { loginRolesFor } from "@/lib/login-roles";
import { safePath } from "@/lib/safe-path";

const HR = ["school_admin", "hr_officer"] as const;
const back = (form: FormData, fallback: string) => {
  return safePath(form.get("back"), fallback);
};
const withParam = (url: string, p: string) => `${url}${url.includes("?") ? "&" : "?"}${p}`;

async function notifyEmployee(employeeId: number, title: string, body: string, link: string) {
  const [e] = await sql<{ user_id: number | null }[]>`select user_id from employees where id = ${employeeId}`;
  if (e?.user_id) await sql`insert into notifications (user_id, title, body, link) values (${e.user_id}, ${title}, ${body}, ${link})`;
}

/** Slip level: approve (pending in an approved run), hold or release. */
export async function setSlipStatus(slipId: number, status: "pending" | "held", form: FormData) {
  const user = await requireSchoolUser([...HR]);
  const [s] = await sql`select p.id from payslips p join payroll_runs r on r.id = p.run_id where p.id = ${slipId} and r.school_id = ${user.schoolId} and p.status <> 'paid'`;
  if (s) {
    await sql`update payslips set status = ${status} where id = ${slipId}`;
    await audit(user, status === "held" ? "payroll.slip_held" : "payroll.slip_released", "payslip", slipId);
  }
  revalidatePath("/admin/payroll");
  redirect(back(form, "/admin/payroll"));
}

/** Principal approval of the whole run (only the school admin can approve). */
export async function approveRun(runId: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  await sql`update payroll_runs set status = 'approved', approved_by = ${user.id} where id = ${runId} and school_id = ${user.schoolId} and status = 'draft'`;
  await audit(user, "payroll.run_approved", "payroll_run", runId);
  revalidatePath("/admin/payroll");
  redirect(withParam(back(form, "/admin/payroll"), "approved=1"));
}

/** Pay an approved run: slips not held become paid, a bank cash-book entry and an expense are recorded. */
export async function payRun(runId: number, form: FormData) {
  const user = await requireSchoolUser([...HR, "accountant"]);
  await requirePermission(user, "payroll.approve");
  const recorded = await sql.begin(async (tx) => {
    const [r] = await tx<{ period: string }[]>`select period from payroll_runs
      where id = ${runId} and school_id = ${user.schoolId} and status = 'approved' for update`;
    if (!r) return false;
    const [{ total, count }] = await tx<{ total: number; count: number }[]>`
      with u as (update payslips set status = 'paid' where run_id = ${runId} and status = 'pending' returning net) select coalesce(sum(net), 0)::float as total, count(*)::int as count from u`;
    if (!count) return false;
    await tx`update payroll_runs set status = 'paid', paid_on = current_date where id = ${runId}`;
    const [ex] = await tx<{ id: number }[]>`
      insert into expenses (school_id, category, vendor, description, amount, spent_on, method, status, submitted_by, approved_by)
      values (${user.schoolId}, 'Salaries', 'Staff payroll', ${`Salaries ${r.period}`}, ${total}, current_date, 'bank', 'paid', ${user.id}, ${user.id}) returning id`;
    await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by)
      values (${user.schoolId}, school_today(${user.schoolId}), ${`Salaries ${r.period}`}, 'out', ${total}, 'bank', 'expense', ${ex.id}, ${user.id})`;
    await tx`insert into notifications (user_id, title, body, link)
      select e.user_id, 'Salary recorded', ${`Your payslip for ${r.period} is ready.`}, '/payslips/' || p.id
      from payslips p join employees e on e.id = p.employee_id where p.run_id = ${runId} and p.status = 'paid' and e.user_id is not null`;
    return true;
  });
  if (!recorded) redirect(withParam(back(form, "/admin/payroll"), "error=approve"));
  await audit(user, "payroll.run_paid", "payroll_run", runId, {}, "warning");
  revalidatePath("/admin/payroll");
  redirect(withParam(back(form, "/admin/payroll"), "paid=1"));
}

/** Create next month's draft run from active staff; unpaid absences in the last 30 days are deducted at basic/30 a day. */
export async function generateRun(form: FormData) {
  const user = await requireSchoolUser([...HR]);
  const [p] = await sql<{ period: string }[]>`
    select to_char(coalesce((select max(to_date(period, 'FMMonth YYYY')) from payroll_runs where school_id = ${user.schoolId}) + interval '1 month', date_trunc('month', current_date)), 'FMMonth YYYY') as period`;
  const [run] = await sql<{ id: number }[]>`insert into payroll_runs (school_id, period) values (${user.schoolId}, ${p.period}) on conflict do nothing returning id`;
  if (!run) redirect(withParam(back(form, "/admin/payroll"), "error=exists"));
  await sql`
    insert into payslips (run_id, employee_id, basic, allowances, deductions, net)
    select ${run.id}, e.id, e.basic_salary, e.allowances, d.ded, e.basic_salary + e.allowances - d.ded
    from employees e cross join lateral (
      select round(e.basic_salary * 0.05 + e.basic_salary / 30 * (select count(*) from staff_attendance sa where sa.employee_id = e.id and sa.status = 'absent' and sa.on_date > current_date - 30)) as ded) d
    where e.school_id = ${user.schoolId} and e.status <> 'resigned'`;
  await audit(user, "payroll.run_generated", "payroll_run", run.id, { period: p.period });
  revalidatePath("/admin/payroll");
  redirect(withParam(back(form, "/admin/payroll").replace(/run=\d+/, ""), `run=${run.id}&generated=1`));
}

export async function decideLeave(id: number, decision: "approved" | "rejected", form: FormData) {
  const user = await requireSchoolUser([...HR]);
  const [l] = await sql<{ employee_id: number; from_date: string; to_date: string; kind: string }[]>`
    update leave_requests set status = ${decision}, decided_by = ${user.id} where id = ${id} and school_id = ${user.schoolId} and status = 'pending'
    returning employee_id, from_date::text, to_date::text, kind`;
  if (l) {
    if (decision === "approved") {
      await sql`
        insert into staff_attendance (school_id, employee_id, on_date, status, source)
        select ${user.schoolId}, ${l.employee_id}, d::date, 'leave', 'leave' from generate_series(${l.from_date}::date, ${l.to_date}::date, '1 day') d
        where extract(isodow from d) < 7
        on conflict (employee_id, on_date) do update set status = 'leave', source = 'leave'`;
      // A teacher with lessons needs cover: tell the school admin and coordinators who manage staff.
      const [t] = await sql<{ name: string; slots: number }[]>`
        select e.name, (select count(*) from timetable_slots ts where ts.teacher_id = e.id)::int as slots from employees e where e.id = ${l.employee_id}`;
      if (t && t.slots > 0) {
        await sql`
          insert into notifications (user_id, title, body, link)
          select u.id, 'Arrange cover', ${`${t.name} is on ${l.kind} leave from ${l.from_date} to ${l.to_date}. Choose substitutes for their lessons.`}, ${`/cover?date=${l.from_date}`}
          from users u left join coordinator_grants g on g.user_id = u.id
          where u.school_id = ${user.schoolId} and u.status = 'active' and (u.role = 'school_admin' or (u.role = 'coordinator' and g.staff))`;
      }
    }
    await notifyEmployee(l.employee_id, `Leave ${decision}`, `Your ${l.kind} leave from ${l.from_date} to ${l.to_date} was ${decision}.`, "/account");
    await audit(user, `leave.${decision}`, "leave_request", id);
  }
  revalidatePath("/hr/leave");
  redirect(withParam(back(form, "/hr/leave"), `decided=${decision}`));
}

const employeeSchema = z.object({
  name: z.string().trim().min(3, "Enter the full name"),
  designation: z.string().trim().min(2, "Enter a designation"),
  department: z.string().trim().min(2, "Enter a department"),
  phone: z.string().trim().max(20),
  email: z.union([z.literal(""), z.email("Enter a valid email")]),
  cnic: z.union([z.literal(""), z.string().regex(/^\d{5}-\d{7}-\d$/, "Use the format 35202-1234567-1")]),
  joined_on: z.iso.date("Choose a joining date"),
  basic_salary: z.coerce.number().min(0),
  allowances: z.coerce.number().min(0),
  status: z.enum(["active", "on_leave", "resigned"]),
  account_role: z.enum(["", "teacher", "accountant", "hr_officer", "librarian", "transport_manager"]).optional(),
});
export type EmployeeFormState = { errors?: Record<string, string[] | undefined>; message?: string } | undefined;

export async function saveEmployee(id: number | null, _prev: EmployeeFormState, form: FormData): Promise<EmployeeFormState> {
  const user = await requireSchoolUser([...HR]);
  const d = employeeSchema.safeParse(Object.fromEntries(form));
  if (!d.success) return { errors: z.flattenError(d.error).fieldErrors, message: "Check the highlighted fields." };
  const v = d.data;
  if (v.account_role && !loginRolesFor(user.role).includes(v.account_role)) {
    return { errors: { account_role: ["Only the school admin can create this login."] }, message: "Save the employee without a login, then ask the school admin to invite them." };
  }
  if (id && user.role !== "school_admin") {
    const [own] = await sql<{ basic_salary: number; allowances: number }[]>`select basic_salary::float, allowances::float from employees where id = ${id} and school_id = ${user.schoolId} and user_id = ${user.id}`;
    if (own && (own.basic_salary !== v.basic_salary || own.allowances !== v.allowances)) {
      return { errors: { basic_salary: ["You can't change your own salary."] }, message: "Ask the school admin to change your salary or allowances." };
    }
  }
  // Check the login email before saving anything, so a clash doesn't leave a saved employee behind on a "new" form
  // (submitting again would then create the same person twice).
  if (v.account_role && v.email) {
    const [{ taken }] = await sql<{ taken: boolean }[]>`select email_in_use(${v.email}) as taken`;
    if (taken) return { errors: { email: ["A login already uses this email."] }, message: "Use another email for the login, or leave the login role empty." };
  }
  if (!id) {
    const limit = await checkLimit(user.schoolId, "staff");
    if (!limit.ok) return { errors: {}, message: limit.message };
  }
  let empId = id;
  if (id) {
    await sql`update employees set name = ${v.name}, designation = ${v.designation}, department = ${v.department}, phone = ${v.phone}, email = ${v.email}, cnic = ${v.cnic},
      joined_on = ${v.joined_on}, basic_salary = ${v.basic_salary}, allowances = ${v.allowances}, status = ${v.status} where id = ${id} and school_id = ${user.schoolId}`;
    await audit(user, "employee.updated", "employee", id);
  } else {
    // Number under a per-school lock so two HR users adding staff at once can't collide on the employee number.
    const e = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(${user.schoolId}, 1002)`;
      const [{ n }] = await tx<{ n: number }[]>`select coalesce(max(substring(employee_no from 5)::int), 0) + 1 as n from employees where school_id = ${user.schoolId}`;
      const [row] = await tx<{ id: number }[]>`
        insert into employees (school_id, employee_no, name, designation, department, phone, email, cnic, joined_on, basic_salary, allowances, status)
        values (${user.schoolId}, ${`EMP-${String(n).padStart(3, "0")}`}, ${v.name}, ${v.designation}, ${v.department}, ${v.phone}, ${v.email}, ${v.cnic}, ${v.joined_on}, ${v.basic_salary}, ${v.allowances}, ${v.status})
        returning id`;
      return row;
    });
    empId = e.id;
    await audit(user, "employee.created", "employee", e.id);
  }
  if (v.account_role && v.email && empId) {
    const [{ taken }] = await sql<{ taken: boolean }[]>`select email_in_use(${v.email}) as taken`;
    if (taken) return { errors: { email: ["A login already uses this email."] }, message: "Employee saved, but the login could not be created." };
    const [u] = await sql<{ id: number }[]>`
      insert into users (school_id, name, email, phone, password_hash, role, status) values (${user.schoolId}, ${v.name}, ${v.email.toLowerCase()}, ${v.phone}, ${await hashPassword(randomBytes(18).toString("hex"))}, ${v.account_role}, 'invited') returning id`;
    await sql`update employees set user_id = ${u.id} where id = ${empId}`;
    await ensureInstitutionalEmail(u.id);
    await audit(user, "user.invited", "user", u.id, { role: v.account_role });
    const token = await createToken(u.id, "reset", 60 * 24 * 7);
    await emailInvite(u.id, token);
    revalidatePath("/hr/employees");
    redirect(`/hr/employees/${empId}?saved=1&invite=${token}`);
  }
  revalidatePath("/hr/employees");
  redirect(`/hr/employees/${empId}?saved=1`);
}

/** Manual staff register for a date (biometric entries can be overridden). */
export async function saveStaffAttendance(onDate: string, form: FormData) {
  const user = await requireSchoolUser([...HR]);
  let n = 0;
  for (const [k, v] of form.entries()) {
    if (!k.startsWith("st_") || !v) continue;
    const empId = Number(k.slice(3));
    const [old] = await sql<{ status: string }[]>`select status from staff_attendance where employee_id = ${empId} and on_date = ${onDate} and school_id = ${user.schoolId}`;
    if (old && old.status !== String(v)) {
      await sql`insert into attendance_corrections (school_id, employee_id, on_date, field, old_value, new_value, reason, actor_id)
        values (${user.schoolId}, ${empId}, ${onDate}, 'status', ${old.status}, ${String(v)}, 'Manual override in the staff register', ${user.id})`;
    }
    await sql`
      insert into staff_attendance (school_id, employee_id, on_date, status, check_in, source)
      select ${user.schoolId}, id, ${onDate}, ${String(v)}, case when ${String(v)} in ('present','late') then localtime(0) end, 'manual' from employees where id = ${empId} and school_id = ${user.schoolId}
      on conflict (employee_id, on_date) do update set status = excluded.status, source = case when staff_attendance.status = excluded.status then staff_attendance.source else 'manual' end`;
    n++;
  }
  await audit(user, "staff_attendance.saved", "date", onDate, { count: n });
  revalidatePath("/hr/attendance");
  redirect(`/hr/attendance?date=${onDate}&saved=1`);
}
