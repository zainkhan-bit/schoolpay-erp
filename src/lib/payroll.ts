import "server-only";
import type { TransactionSql } from "postgres";
import type { getSetting } from "./settings";
import { sql } from "./db";

type Rules = Awaited<ReturnType<typeof getSetting<"payroll">>>;

/**
 * The months payroll can be prepared for: any month up to the current one that has no run yet. A new school starts with the current month.
 * `next` is the month after the last run; null when payroll is up to date.
 */
export async function payrollMonths(schoolId: number) {
  const [m] = await sql<{ current: string; next: string }[]>`
    select to_char(school_today(${schoolId}), 'YYYY-MM') as current,
      to_char(coalesce((select max(to_date(period, 'FMMonth YYYY')) from payroll_runs where school_id = ${schoolId}) + interval '1 month', school_today(${schoolId})), 'YYYY-MM') as next`;
  return { current: m.current, next: m.next <= m.current ? m.next : null };
}

/**
 * Payslips of a draft run, worked out from the month it is for: salary and allowances, less the school's percentage and the days
 * marked absent in that month at a thirtieth of the basic salary. People who joined after the month are left out. Held slips stay held.
 */
export async function writeSlips(tx: TransactionSql, schoolId: number, runId: number, month: string, rules: Rules) {
  const held = await tx<{ employee_id: number }[]>`select employee_id from payslips where run_id = ${runId} and status = 'held'`;
  await tx`delete from payslips where run_id = ${runId}`;
  const first = `${month}-01`;
  await tx`
    insert into payslips (run_id, employee_id, basic, allowances, tax, absence_days, absence_deduction, deductions, net, status)
    select ${runId}, e.id, e.basic_salary, e.allowances, t.tax, a.days, x.cut, t.tax + x.cut, e.basic_salary + e.allowances - t.tax - x.cut,
      case when e.id = any(${held.map((h) => h.employee_id)}::int[]) then 'held' else 'pending' end
    from employees e
    cross join lateral (select count(*)::int as days from staff_attendance sa where sa.employee_id = e.id and sa.status = 'absent'
      and sa.on_date >= ${first}::date and sa.on_date < ${first}::date + interval '1 month') a
    cross join lateral (select round(e.basic_salary * ${rules.deductionPercent}::numeric / 100) as tax) t
    cross join lateral (select case when ${rules.absenceDeduction} then least(e.basic_salary - t.tax, round(e.basic_salary / 30 * a.days)) else 0 end as cut) x
    where e.school_id = ${schoolId} and e.status <> 'resigned' and e.joined_on < ${first}::date + interval '1 month'`;
}

/** Books salaries that were paid: an expense, the bank entry of the cash book, and a note to each person. */
export async function bookSalaries(tx: TransactionSql, schoolId: number, userId: number, description: string, period: string, total: number, slipIds: number[]) {
  const [ex] = await tx<{ id: number }[]>`
    insert into expenses (school_id, category, vendor, description, amount, spent_on, method, status, submitted_by, approved_by)
    values (${schoolId}, 'Salaries', 'Staff payroll', ${description}, ${total}, school_today(${schoolId}), 'bank', 'paid', ${userId}, ${userId}) returning id`;
  await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by)
    values (${schoolId}, school_today(${schoolId}), ${description}, 'out', ${total}, 'bank', 'expense', ${ex.id}, ${userId})`;
  await tx`insert into notifications (user_id, title, body, link)
    select e.user_id, 'Salary recorded', ${`Your payslip for ${period} is ready.`}, '/payslips/' || p.id
    from payslips p join employees e on e.id = p.employee_id where p.id = any(${slipIds}::int[]) and e.user_id is not null`;
}
