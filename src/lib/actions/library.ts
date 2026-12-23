"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "@/lib/auth";
import { requirePermission } from "../permissions";
import { sql } from "@/lib/db";
import { safePath } from "@/lib/safe-path";
import { getSetting, saveSetting } from "@/lib/settings";

const ROLES = ["librarian", "school_admin"] as const;
const go = (form: FormData, fallback: string, p: string) => {
  const url = safePath(form.get("back"), fallback);
  redirect(`${url}${url.includes("?") ? "&" : "?"}${p}`);
};

const bookSchema = z.object({
  title: z.string().trim().min(2), author: z.string().trim().min(2), isbn: z.string().trim().max(20),
  category: z.string().trim().min(2), shelf: z.string().trim().max(20), copies: z.coerce.number().int().min(1).max(500),
});

export async function saveBook(id: number | null, form: FormData) {
  const user = await requireSchoolUser([...ROLES]);
  await requirePermission(user, "library.manage");
  const d = bookSchema.safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`${id ? `/library/catalog/${id}` : "/library/catalog/new"}?error=1`);
  const v = d.data;
  if (id) {
    // copies can't drop below what is currently out on loan
    const [b] = await sql<{ id: number }[]>`
      update books set title = ${v.title}, author = ${v.author}, isbn = ${v.isbn}, category = ${v.category}, shelf = ${v.shelf},
        available = ${v.copies} - (select count(*) from book_loans l where l.book_id = books.id and l.returned_on is null), copies = ${v.copies}
      where id = ${id} and school_id = ${user.schoolId} and ${v.copies} >= (select count(*) from book_loans l where l.book_id = books.id and l.returned_on is null) returning id`;
    if (!b) redirect(`/library/catalog/${id}?error=copies`);
    await audit(user, "library.book_updated", "book", id);
    revalidatePath("/library/catalog");
    redirect(`/library/catalog/${id}?saved=1`);
  }
  const [b] = await sql<{ id: number }[]>`insert into books (school_id, title, author, isbn, category, shelf, copies, available)
    values (${user.schoolId}, ${v.title}, ${v.author}, ${v.isbn}, ${v.category}, ${v.shelf}, ${v.copies}, ${v.copies}) returning id`;
  await audit(user, "library.book_added", "book", b.id);
  revalidatePath("/library/catalog");
  redirect(`/library/catalog/${b.id}?saved=1`);
}

/** Fine, loan length and how many books one person may have. Loans already out keep their due date. */
export async function saveLibraryRules(form: FormData) {
  const user = await requireSchoolUser([...ROLES]);
  await requirePermission(user, "library.manage");
  const d = z.object({ fine_per_day: z.coerce.number().int().min(0).max(1000), loan_days: z.coerce.number().int().min(1).max(60), student_limit: z.coerce.number().int().min(1).max(50), staff_limit: z.coerce.number().int().min(1).max(50) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect("/library/issue?error=rules");
  const rules = { finePerDay: d.data.fine_per_day, loanDays: d.data.loan_days, studentLimit: d.data.student_limit, staffLimit: d.data.staff_limit };
  await saveSetting(user.schoolId, "library", rules);
  await audit(user, "library.rules_saved", "school", user.schoolId, rules);
  revalidatePath("/library");
  redirect("/library/issue?rules=1");
}

/** Issue: checks stock and the school's borrowing limit, and blocks members with overdue books. */
export async function issueBook(form: FormData) {
  const user = await requireSchoolUser([...ROLES]);
  await requirePermission(user, "library.manage");
  const kind = String(form.get("kind"));
  const memberId = Number(form.get("member_id"));
  const bookId = Number(form.get("book_id"));
  const rules = await getSetting(user.schoolId, "library");
  const days = Math.min(60, Math.max(1, Number(form.get("days")) || rules.loanDays));
  const back = `/library/issue?member=${kind}-${memberId}`;
  if (!memberId || !bookId) redirect(`${back}&error=missing`);
  // The borrower must belong to this school (ids come from the form).
  const [own] = kind === "staff"
    ? await sql`select 1 from employees where id = ${memberId} and school_id = ${user.schoolId} and status <> 'resigned'`
    : await sql`select 1 from students where id = ${memberId} and school_id = ${user.schoolId} and status = 'active'`;
  if (!own) redirect(`${back}&error=missing`);
  const col = kind === "staff" ? sql`employee_id` : sql`student_id`;
  // Take the copy and record the loan together, so a failed insert can't lose a copy from stock.
  // One borrower at a time, so two desks can't pass the limit together.
  const loan = await sql.begin(async (tx) => {
    await tx`select 1 from ${tx(kind === "staff" ? "employees" : "students")} where id = ${memberId} for update`;
    const [m] = await tx<{ open: number; overdue: number }[]>`
      select count(*) filter (where returned_on is null)::int as open, count(*) filter (where returned_on is null and due_on < current_date)::int as overdue
      from book_loans where school_id = ${user.schoolId} and ${tx(kind === "staff" ? "employee_id" : "student_id")} = ${memberId}`;
    if (m.overdue > 0) return "overdue";
    if (m.open >= (kind === "staff" ? rules.staffLimit : rules.studentLimit)) return "limit";
    const [b] = await tx<{ id: number }[]>`update books set available = available - 1 where id = ${bookId} and school_id = ${user.schoolId} and available > 0 returning id`;
    if (!b) return "stock";
    const [row] = await tx<{ id: number }[]>`
      insert into book_loans (school_id, book_id, student_id, employee_id, issued_on, due_on, issued_by)
      values (${user.schoolId}, ${bookId}, ${kind === "staff" ? null : memberId}, ${kind === "staff" ? memberId : null}, current_date, current_date + ${days}::int, ${user.id}) returning id`;
    return row;
  });
  if (typeof loan === "string") redirect(`${back}&error=${loan}`);
  await audit(user, "library.book_issued", "book_loan", loan.id, { bookId, kind, memberId });
  revalidatePath("/library");
  redirect(`${back}&issued=1`);
}

/** Return with the school's fine per late day; a paid fine goes to the cash book. */
export async function returnLoan(loanId: number, form: FormData) {
  const user = await requireSchoolUser([...ROLES]);
  await requirePermission(user, "library.manage");
  const { finePerDay } = await getSetting(user.schoolId, "library");
  const l = await sql.begin(async (tx) => {
    const [row] = await tx<{ id: number; fine: number; book_id: number; title: string }[]>`
      update book_loans l set returned_on = current_date, fine = greatest(0, current_date - l.due_on) * ${finePerDay}::int
      from books b where b.id = l.book_id and l.id = ${loanId} and l.school_id = ${user.schoolId} and l.returned_on is null returning l.id, l.fine, l.book_id, b.title`;
    if (!row) return null;
    await tx`update books set available = least(copies, available + 1) where id = ${row.book_id} and school_id = ${user.schoolId}`;
    if (row.fine > 0 && form.get("fine_paid") === "on") {
      await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by)
        values (${user.schoolId}, school_today(${user.schoolId}), ${`Library fine · ${row.title}`}, 'in', ${row.fine}, 'cash', 'library_fine', ${row.id}, ${user.id})`;
    }
    return row;
  });
  if (!l) return go(form, "/library/issue", "error=returned");
  await audit(user, "library.book_returned", "book_loan", l.id, { fine: l.fine });
  revalidatePath("/library");
  go(form, "/library/issue", `returned=1&fine=${l.fine}`);
}

export async function renewLoan(loanId: number, form: FormData) {
  const user = await requireSchoolUser([...ROLES]);
  await requirePermission(user, "library.manage");
  const { loanDays } = await getSetting(user.schoolId, "library");
  const [l] = await sql`update book_loans set due_on = greatest(due_on, current_date) + ${loanDays}::int
    where id = ${loanId} and school_id = ${user.schoolId} and returned_on is null and due_on >= current_date and due_on - issued_on < ${loanDays * 3} returning id`;
  await audit(user, "library.loan_renewed", "book_loan", loanId, { ok: !!l });
  go(form, "/library/issue", l ? "renewed=1" : "error=renew");
}

/** Notify the borrower (student and their guardian, or the staff member). */
export async function remindBorrower(loanId: number, form: FormData) {
  const user = await requireSchoolUser([...ROLES]);
  await requirePermission(user, "library.manage");
  const r = await sql`
    insert into notifications (user_id, title, body, link)
    select u, 'Library book due', 'Please return "' || b.title || '" (due ' || to_char(l.due_on, 'DD Mon') || '). Late fine is PKR 20 per day.', ''
    from book_loans l join books b on b.id = l.book_id left join students s on s.id = l.student_id left join guardians g on g.id = s.guardian_id left join employees e on e.id = l.employee_id
    cross join lateral unnest(array[s.user_id, g.user_id, e.user_id]) u
    where l.id = ${loanId} and l.school_id = ${user.schoolId} and u is not null`;
  await audit(user, "library.reminder_sent", "book_loan", loanId, { recipients: r.count });
  go(form, "/library", `reminded=${r.count}`);
}
