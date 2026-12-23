"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, createToken, hashPassword, requireSchoolUser } from "@/lib/auth";
import { randomBytes } from "node:crypto";
import { requirePermission } from "@/lib/permissions";
import { sql, together } from "@/lib/db";
import { ensureInstitutionalEmail } from "@/lib/identity";
import { checkLimit } from "@/lib/subscription";
import { keepLink } from "@/lib/flash-link";
import { emailInvite } from "@/lib/mailer";
import { loginRolesFor } from "@/lib/login-roles";
import { bookSalaries, payrollMonths, writeSlips } from "@/lib/payroll";
import { safePath } from "@/lib/safe-path";
import { getSetting, saveSetting } from "@/lib/settings";

const HR = ["school_admin", "hr_officer"] as const;
const back = (form: FormData, fallback: string) => {
  return safePath(form.get("back"), fallback);
};
const withParam = (url: string, p: string) => `${url}${url.includes("?") ? "&" : "?"}${p}`;

async function notifyEmployee(employeeId: number, title: string, body: string, link: string) {
  const [e] = await sql<{ user_id: number | null }[]>`select user_id from employees where id = ${employeeId}`;
  if (e?.user_id) await sql`insert into notifications (user_id, title, body, link) values (${e.user_id}, ${title}, ${body}, ${link})`;
}

/** Hold a payslip, or release it. A payslip released after its run was paid is then paid on its own. */
export async function setSlipStatus(slipId: number, status: "pending" | "held", form: FormData) {
  const user = await requireSchoolUser([...HR]);
  const [s] = await sql`
    update payslips p set status = ${status} from payroll_runs r, employees e
    where p.id = ${slipId} and r.id = p.run_id and e.id = p.employee_id and r.school_id = ${user.schoolId} and p.status <> 'paid'
      and (${user.role === "school_admin"} or e.user_id is distinct from ${user.id}) returning p.id`;
  if (s) await audit(user, status === "held" ? "payroll.slip_held" : "payroll.slip_released", "payslip", slipId);
  revalidatePath("/admin/payroll");
  redirect(back(form, "/admin/payroll"));
}

/** Principal approval of the whole run (only the school admin can approve). */
export async function approveRun(runId: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const [r] = await sql`update payroll_runs set status = 'approved', approved_by = ${user.id} where id = ${runId} and school_id = ${user.schoolId} and status = 'draft' returning id`;
  if (r) await audit(user, "payroll.run_approved", "payroll_run", runId);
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
    const paid = await tx<{ id: number; net: number }[]>`update payslips set status = 'paid', paid_on = school_today(${user.schoolId}) where run_id = ${runId} and status = 'pending' returning id, net::float`;
    if (!paid.length) return false;
    await tx`update payroll_runs set status = 'paid', paid_on = school_today(${user.schoolId}) where id = ${runId}`;
    await bookSalaries(tx, user.schoolId, user.id, `Salaries ${r.period}`, r.period, paid.reduce((a, p) => a + p.net, 0), paid.map((p) => p.id));
    return true;
  });
  if (!recorded) redirect(withParam(back(form, "/admin/payroll"), "error=approve"));
  await audit(user, "payroll.run_paid", "payroll_run", runId, {}, "warning");
  revalidatePath("/admin/payroll");
  redirect(withParam(back(form, "/admin/payroll"), "paid=1"));
}

/** Pay one payslip that was on hold when its run was paid, with an expense and a cash-book entry of its own. */
export async function paySlip(slipId: number, form: FormData) {
  const user = await requireSchoolUser([...HR, "accountant"]);
  await requirePermission(user, "payroll.approve");
  const paid = await sql.begin(async (tx) => {
    const [p] = await tx<{ net: number; period: string; name: string }[]>`
      update payslips p set status = 'paid', paid_on = school_today(${user.schoolId}) from payroll_runs r, employees e
      where p.id = ${slipId} and p.status = 'pending' and r.id = p.run_id and r.school_id = ${user.schoolId} and r.status = 'paid' and e.id = p.employee_id
        and (${user.role === "school_admin"} or e.user_id is distinct from ${user.id})
      returning p.net::float, r.period, e.name`;
    if (p) await bookSalaries(tx, user.schoolId, user.id, `Salary ${p.period} · ${p.name}`, p.period, p.net, [slipId]);
    return p;
  });
  if (!paid) redirect(withParam(back(form, "/admin/payroll"), "error=slip"));
  await audit(user, "payroll.slip_paid", "payslip", slipId, { amount: paid.net }, "warning");
  revalidatePath("/admin/payroll");
  redirect(withParam(back(form, "/admin/payroll"), "slip_paid=1"));
}

/** Create a month's draft run from the staff who worked in it. Future months can't be prepared: their attendance doesn't exist yet. */
export async function generateRun(form: FormData) {
  const user = await requireSchoolUser([...HR]);
  const url = back(form, "/admin/payroll"), months = await payrollMonths(user.schoolId);
  const asked = String(form.get("month") ?? ""), month = /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : months.next;
  if (!month || month > months.current) redirect(withParam(url, "error=future"));
  const rules = await getSetting(user.schoolId, "payroll");
  const run = await sql.begin(async (tx) => {
    const [r] = await tx<{ id: number; period: string }[]>`
      insert into payroll_runs (school_id, period) values (${user.schoolId}, to_char(${`${month}-01`}::date, 'FMMonth YYYY')) on conflict do nothing returning id, period`;
    if (r) await writeSlips(tx, user.schoolId, r.id, month, rules);
    return r;
  });
  if (!run) redirect(withParam(url, "error=exists"));
  await audit(user, "payroll.run_generated", "payroll_run", run.id, { period: run.period });
  revalidatePath("/admin/payroll");
  redirect(withParam(url.replace(/run=\d+/, ""), `run=${run.id}&generated=1`));
}

/** Work a draft out again after attendance, salaries or the payroll rules changed. */
export async function recalculateRun(runId: number, form: FormData) {
  const user = await requireSchoolUser([...HR]);
  const rules = await getSetting(user.schoolId, "payroll");
  const done = await sql.begin(async (tx) => {
    const [r] = await tx<{ month: string }[]>`select to_char(to_date(period, 'FMMonth YYYY'), 'YYYY-MM') as month from payroll_runs where id = ${runId} and school_id = ${user.schoolId} and status = 'draft' for update`;
    if (r) await writeSlips(tx, user.schoolId, runId, r.month, rules);
    return !!r;
  });
  if (done) await audit(user, "payroll.run_recalculated", "payroll_run", runId);
  revalidatePath("/admin/payroll");
  redirect(withParam(back(form, "/admin/payroll"), done ? "recalculated=1" : "error=draft"));
}

/** What is taken from salaries besides absences. Applies to drafts made or recalculated from now on. */
export async function savePayrollRules(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = z.object({ percent: z.coerce.number().min(0).max(50), label: z.string().trim().min(3).max(40) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect("/admin/payroll?error=rules");
  const rules = { deductionPercent: d.data.percent, deductionLabel: d.data.label, absenceDeduction: form.get("absence") === "on" };
  await saveSetting(user.schoolId, "payroll", rules);
  await audit(user, "payroll.rules_saved", "school", user.schoolId, rules, "warning");
  redirect("/admin/payroll?rules=1");
}

export async function decideLeave(id: number, decision: "approved" | "rejected", form: FormData) {
  const user = await requireSchoolUser([...HR]);
  await together(async () => {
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
  });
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
    const email = v.email.toLowerCase(), role = v.account_role, hash = await hashPassword(randomBytes(18).toString("hex"));
    const u = await together(async () => {
      const [u] = await sql<{ id: number }[]>`
      insert into users (school_id, name, email, phone, password_hash, role, status) values (${user.schoolId}, ${v.name}, ${email}, ${v.phone}, ${hash}, ${role}, 'invited') returning id`;
      await sql`update employees set user_id = ${u.id} where id = ${empId}`;
      await ensureInstitutionalEmail(u.id);
      await audit(user, "user.invited", "user", u.id, { role });
      return u;
    });
    const token = await createToken(u.id, "reset", 60 * 24 * 7);
    await emailInvite(u.id, token);
    revalidatePath("/hr/employees");
    await keepLink(`employee-${empId}`, `/reset-password?token=${token}`);
    redirect(`/hr/employees/${empId}?saved=1`);
  }
  revalidatePath("/hr/employees");
  redirect(`/hr/employees/${empId}?saved=1`);
}

/** Manual staff register for a date (biometric entries can be overridden). */
export async function saveStaffAttendance(onDate: string, form: FormData) {
  const user = await requireSchoolUser([...HR]);
  await together(async () => {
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
  });
  revalidatePath("/hr/attendance");
  redirect(`/hr/attendance?date=${onDate}&saved=1`);
}
