import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { Tabs } from "@/components/ui/tabs";
import { saveLibraryRules, issueBook, renewLoan, returnLoan } from "@/lib/actions/library";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dayMonth, pkr } from "@/lib/format";
import { findMembers, getLibraryStats, listBooks, listLoans } from "@/lib/queries/library";
import { can } from "@/lib/permissions";
import { getSetting } from "@/lib/settings";

export const metadata: Metadata = { title: "Issue & return · School Pay" };
const str = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);
const btn = "text-[11px] font-bold text-brand hover:underline";
const ERR: Record<string, string> = {
  missing: "Choose a member and a book.", overdue: "This member has an overdue book. Process the return first.",
  limit: "This member already has as many books as the library rules allow.", rules: "Check the library rules: the fine is 0 to 1,000 rupees, loans 1 to 60 days, limits 1 to 50 books.", stock: "No copies of that book are on the shelf.",
  renew: "Only loans that are not overdue can be renewed, up to two times.", returned: "That loan was already returned.",
};

export default async function IssueReturnPage({ searchParams }: PageProps<"/library/issue">) {
  const user = await requireSchoolUser(["librarian", "school_admin"]);
  const sp = await searchParams;
  const q = str(sp.q);
  const [kind, idStr] = (str(sp.member) ?? "").split("-");
  const memberId = Number(idStr) || 0;
  const state = (str(sp.state) ?? "active") as "active" | "overdue" | "due" | "returned";
  const [rules, mayEdit] = await Promise.all([getSetting(user.schoolId, "library"), can(user, "library.manage")]);
  const [k, members, books, loans, [{ renewed }]] = await Promise.all([
    getLibraryStats(user.schoolId), q ? findMembers(user.schoolId, q) : Promise.resolve([]), listBooks(user.schoolId),
    listLoans(user.schoolId, { state, limit: 60 }),
    sql<{ renewed: number }[]>`select count(*)::int as renewed from audit_log where school_id = ${user.schoolId} and action = 'library.loan_renewed' and created_at::date = current_date`,
  ]);
  const [member] = memberId ? await sql<{ name: string; ref: string; detail: string }[]>`${kind === "staff"
    ? sql`select name, employee_no as ref, designation as detail from employees where id = ${memberId} and school_id = ${user.schoolId}`
    : sql`select s.full_name as name, s.admission_no as ref, coalesce(c.name || se.name, '') as detail from students s left join sections se on se.id = s.section_id left join classes c on c.id = se.class_id where s.id = ${memberId} and s.school_id = ${user.schoolId}`}` : [];
  const memberLoans = member ? await listLoans(user.schoolId, { state: "active", ...(kind === "staff" ? { employeeId: memberId } : { studentId: memberId }) }) : [];
  const here = `/library/issue?state=${state}${member ? `&member=${kind}-${memberId}` : ""}`;
  const limit = kind === "staff" ? rules.staffLimit : rules.studentLimit;

  return (
    <>
      <PageHeader title="Issue & return" subtitle="Scan a member ID or search by name, then issue or take back books" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Something went wrong."}</Notice></div>}
      {sp.issued && <div className="mb-4"><Notice>Book issued. Due back in {rules.loanDays} days.</Notice></div>}
      {sp.returned && <div className="mb-4"><Notice>{Number(sp.fine) > 0 ? `Returned late. Fine ${pkr(Number(sp.fine))}.` : "Returned on time."}</Notice></div>}
      {sp.renewed && <div className="mb-4"><Notice>Loan renewed for {rules.loanDays} more days.</Notice></div>}
      <StatGrid>
        <StatCard label="Returned today" value={k.returned_today} note={`${k.on_time_today} on time`} />
        <StatCard label="Renewed today" value={renewed} note={`Loans run ${rules.loanDays} days`} tone="blue" />
        <StatCard label="Fines today" value={pkr(k.fines_today)} note={`PKR ${rules.finePerDay} per late day`} tone="amber" />
        <StatCard label="Out on loan" value={k.issued} note={`${k.overdue} overdue`} tone="coral" />
      </StatGrid>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="p-5" id="loans">
          <CardHeader title="Recent transactions" subtitle="Return or renew from here" />
          <div className="mt-3"><Tabs current={state} items={[["active", "On loan"], ["overdue", "Overdue"], ["due", "Due soon"], ["returned", "Returned"]].map(([v, l]) => ({ label: l, value: v, href: `/library/issue?state=${v}${member ? `&member=${kind}-${memberId}` : ""}#loans` }))} /></div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[12px]">
              <thead><tr className="bg-canvas text-[10px] font-bold text-muted uppercase"><th className="rounded-l-12 px-4 py-[10px]">Member</th><th>Book</th><th>Due date</th><th>Status</th><th className="rounded-r-12 px-4 text-right">Action</th></tr></thead>
              <tbody>
                {loans.map((l) => (
                  <tr key={l.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-3"><Link className="font-bold text-ink hover:text-brand" href={`/library/issue?member=${l.kind}-${l.student_id ?? l.employee_id}`}>{l.member_ref} · {l.member.split(" ")[0]}</Link></td>
                    <td>{l.title}</td><td className="text-muted">{dayMonth(l.due_on)}</td>
                    <td>{l.returned_on ? <Badge tone="gray">{l.fine > 0 ? `Returned · ${pkr(l.fine)}` : "Returned"}</Badge> : l.days_late ? <Badge tone="coral">Overdue · {pkr(l.days_late * rules.finePerDay)}</Badge> : l.due_on === new Date().toISOString().slice(0, 10) ? <Badge tone="amber">Due today</Badge> : <Badge tone="blue">Issued</Badge>}</td>
                    <td className="px-4 text-right">
                      {!l.returned_on && (
                        <div className="flex items-center justify-end gap-3">
                          {!l.days_late && <form action={renewLoan.bind(null, l.id)}><input type="hidden" name="back" value={here} /><button className={btn}>Renew</button></form>}
                          <form action={returnLoan.bind(null, l.id)} className="flex items-center gap-2"><input type="hidden" name="back" value={here} />
                            {l.days_late > 0 && <label className="flex items-center gap-1 text-[10px] text-muted"><input type="checkbox" name="fine_paid" defaultChecked /> fine paid</label>}
                            <button className={btn}>Return</button>
                          </form>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loans.length && <p className="py-10 text-center text-[12px] text-muted">No loans in this view.</p>}
          </div>
        </Card>

        <div className="space-y-6">
          {sp.rules && <Notice>Library rules saved. Loans that are already out keep their due date.</Notice>}
          <Card className="p-5">
            <CardHeader title="Member check" subtitle={`Limit ${rules.studentLimit} student / ${rules.staffLimit} staff · PKR ${rules.finePerDay} per late day`} />
            <form action="/library/issue" className="mt-4 flex gap-2"><Input name="q" defaultValue={q} placeholder="Scan member ID or search name" aria-label="Find member" autoFocus /><button className="h-[42px] rounded-12 border border-line px-3 text-[12px] font-bold">Find</button></form>
            {q && (
              <ul className="mt-3">
                {members.length === 0 && <li className="py-2 text-[12px] text-muted">No member found.</li>}
                {members.map((m) => <li key={`${m.kind}-${m.id}`}><Link href={`/library/issue?member=${m.kind}-${m.id}`} className="flex justify-between border-b border-line py-2 text-[12px] last:border-0 hover:text-brand"><span><b>{m.name}</b> <span className="text-muted">{m.ref} · {m.detail}</span></span><span className="text-muted">{m.open} out</span></Link></li>)}
              </ul>
            )}
          </Card>
          {member && (
            <Card className="border-brand p-5">
              <CardHeader title={member.name} subtitle={`${member.ref} · ${member.detail} · ${kind === "staff" ? "Staff" : "Student"}`} action={<Badge tone={memberLoans.length >= limit ? "coral" : "mint"}>{memberLoans.length} / {limit}</Badge>} />
              <ul className="mt-3">{memberLoans.map((l) => <li key={l.id} className="flex justify-between border-b border-line py-2 text-[12px] last:border-0"><span>{l.title}</span><span className={l.days_late ? "font-bold text-[#a23b22]" : "text-muted"}>due {dayMonth(l.due_on)}</span></li>)}</ul>
              <form action={issueBook} className="mt-4 space-y-3">
                <input type="hidden" name="kind" value={kind === "staff" ? "staff" : "student"} /><input type="hidden" name="member_id" value={memberId} />
                <FormField label="Book" name="book_id"><Select id="book_id" name="book_id" defaultValue={str(sp.book) ?? ""} required><option value="">Choose a book…</option>{books.map((b) => <option key={b.id} value={b.id} disabled={b.available === 0}>{b.title} ({b.available} left)</option>)}</Select></FormField>
                <FormField label="Loan days" name="days"><Input id="days" name="days" type="number" min={1} max={60} defaultValue={rules.loanDays} /></FormField>
                <SubmitButton className="w-full" pendingText="Issuing…">Issue book</SubmitButton>
              </form>
            </Card>
          )}
          {mayEdit && (
            <Card className="p-5">
              <details open={sp.error === "rules"}>
                <summary className="cursor-pointer text-[13px] font-bold text-ink">Library rules</summary>
                <form action={saveLibraryRules} className="mt-4 grid grid-cols-2 gap-3">
                  <FormField label="Fine per late day (PKR)" name="fine_per_day"><Input id="fine_per_day" name="fine_per_day" type="number" min={0} max={1000} required defaultValue={rules.finePerDay} /></FormField>
                  <FormField label="Loan days" name="loan_days"><Input id="loan_days" name="loan_days" type="number" min={1} max={60} required defaultValue={rules.loanDays} /></FormField>
                  <FormField label="Books per student" name="student_limit"><Input id="student_limit" name="student_limit" type="number" min={1} max={50} required defaultValue={rules.studentLimit} /></FormField>
                  <FormField label="Books per staff member" name="staff_limit"><Input id="staff_limit" name="staff_limit" type="number" min={1} max={50} required defaultValue={rules.staffLimit} /></FormField>
                  <SubmitButton className="col-span-2" variant="secondary" pendingText="Saving…">Save rules</SubmitButton>
                </form>
              </details>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
