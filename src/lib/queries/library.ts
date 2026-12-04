import "server-only";
import { sql } from "../db";

export const FINE_PER_DAY = 20;
export const LIMITS = { student: 3, staff: 8 };
export const LOAN_DAYS = 14;

export async function getLibraryStats(schoolId: number) {
  const [k] = await sql<{ titles: number; copies: number; available: number; issued: number; overdue: number; fines_due: number; low: number; returned_today: number; on_time_today: number; fines_today: number }[]>`
    select (select count(*) from books where school_id = ${schoolId})::int as titles,
      (select coalesce(sum(copies), 0) from books where school_id = ${schoolId})::int as copies,
      (select coalesce(sum(available), 0) from books where school_id = ${schoolId})::int as available,
      count(*) filter (where returned_on is null)::int as issued,
      count(*) filter (where returned_on is null and due_on < current_date)::int as overdue,
      coalesce(sum((current_date - due_on) * ${FINE_PER_DAY}) filter (where returned_on is null and due_on < current_date), 0)::int as fines_due,
      (select count(*) from books where school_id = ${schoolId} and available <= 1)::int as low,
      count(*) filter (where returned_on = current_date)::int as returned_today,
      count(*) filter (where returned_on = current_date and fine = 0)::int as on_time_today,
      coalesce(sum(fine) filter (where returned_on = current_date), 0)::int as fines_today
    from book_loans where school_id = ${schoolId}`;
  return k;
}

export type Book = { id: number; title: string; author: string; isbn: string; category: string; shelf: string; copies: number; available: number; loans: number };

export async function listBooks(schoolId: number, f: { q?: string; category?: string } = {}) {
  const like = f.q ? `%${f.q}%` : null;
  return sql<Book[]>`
    select b.id, b.title, b.author, b.isbn, b.category, b.shelf, b.copies, b.available, (select count(*) from book_loans l where l.book_id = b.id)::int as loans
    from books b where b.school_id = ${schoolId}
      ${like ? sql`and (b.title ilike ${like} or b.author ilike ${like} or b.isbn ilike ${like} or b.shelf ilike ${like})` : sql``}
      ${f.category ? sql`and b.category = ${f.category}` : sql``}
    order by b.title`;
}

export async function getBook(schoolId: number, id: number) {
  const [b] = await sql<Book[]>`select id, title, author, isbn, category, shelf, copies, available, 0 as loans from books where school_id = ${schoolId} and id = ${id}`;
  return b;
}

export type Loan = { id: number; book_id: number; title: string; member: string; member_ref: string; kind: "student" | "staff"; student_id: number | null; employee_id: number | null; issued_on: string; due_on: string; returned_on: string | null; fine: number; days_late: number };

export async function listLoans(schoolId: number, f: { state?: "active" | "overdue" | "due" | "returned" | "all"; bookId?: number; studentId?: number; employeeId?: number; limit?: number } = {}) {
  const st = f.state ?? "active";
  return sql<Loan[]>`
    select l.id, b.id as book_id, b.title, coalesce(s.full_name, e.name) as member, coalesce(s.admission_no, e.employee_no) as member_ref,
      case when l.student_id is not null then 'student' else 'staff' end as kind, l.student_id, l.employee_id,
      l.issued_on::text, l.due_on::text, l.returned_on::text, l.fine, greatest(0, coalesce(l.returned_on, current_date) - l.due_on)::int as days_late
    from book_loans l join books b on b.id = l.book_id left join students s on s.id = l.student_id left join employees e on e.id = l.employee_id
    where l.school_id = ${schoolId}
      ${st === "active" ? sql`and l.returned_on is null` : st === "overdue" ? sql`and l.returned_on is null and l.due_on < current_date` : st === "due" ? sql`and l.returned_on is null and l.due_on between current_date and current_date + 2` : st === "returned" ? sql`and l.returned_on is not null` : sql``}
      ${f.bookId ? sql`and l.book_id = ${f.bookId}` : sql``}
      ${f.studentId ? sql`and l.student_id = ${f.studentId}` : sql``}
      ${f.employeeId ? sql`and l.employee_id = ${f.employeeId}` : sql``}
    order by (l.returned_on is null) desc, l.due_on, l.id desc limit ${f.limit ?? 100}`;
}

export type Member = { kind: "student" | "staff"; id: number; name: string; ref: string; detail: string; open: number };

/** Find borrowers by admission/employee number or name. */
export async function findMembers(schoolId: number, q: string) {
  const like = `%${q}%`;
  return sql<Member[]>`
    (select 'student' as kind, s.id, s.full_name as name, s.admission_no as ref, coalesce(c.name || se.name, '') as detail,
      (select count(*) from book_loans l where l.student_id = s.id and l.returned_on is null)::int as open
     from students s left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id
     where s.school_id = ${schoolId} and s.status = 'active' and (s.full_name ilike ${like} or s.admission_no ilike ${like}) order by s.full_name limit 8)
    union all
    (select 'staff', e.id, e.name, e.employee_no, e.designation,
      (select count(*) from book_loans l where l.employee_id = e.id and l.returned_on is null)::int
     from employees e where e.school_id = ${schoolId} and e.status <> 'resigned' and (e.name ilike ${like} or e.employee_no ilike ${like}) order by e.name limit 5)`;
}
