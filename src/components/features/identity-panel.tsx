import Link from "next/link";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { sql } from "@/lib/db";
import { date } from "@/lib/format";
import { studentEnrollments } from "@/lib/queries/promotions";
import { issueParentAccount, issueStudentAccount, setAccountStatus } from "@/lib/actions/identity";
import { readmitStudent } from "@/app/(app)/admin/students/actions";
import { Select } from "@/components/ui/form";

type Account = { id: number; status: string; email: string; address: string | null; activated_at: string | null; last_login_at: string | null; status_reason: string };

const EVENT: Record<string, string> = {
  admitted: "Admitted", readmitted: "Re-admitted", transferred_in: "Transferred in", section_changed: "Class or section changed", status_changed: "Status changed", promoted: "Moved to new class for the year",
};
const ERR: Record<string, string> = {
  inactive: "Only active students can get a portal account.", already_active: "That account is already active. Use “Suspend” or ask them to reset their password.",
  no_guardian: "Add a guardian to this student first.", readmit_active: "This student is already active.", readmit_section: "Choose a section to re-admit into.",
  readmit_elsewhere: "This student is currently enrolled at another school.", plan_limit: "Your plan's student limit is reached. Upgrade in Billing first.", self: "You can’t change your own account here.", reason: "Give a short reason (3+ characters).", missing: "That account could not be changed.",
};

async function account(userId: number | null): Promise<Account | null> {
  if (!userId) return null;
  const [a] = await sql<Account[]>`
    select u.id, u.status, u.email, u.activated_at::text, u.last_login_at::text, u.status_reason,
      (select value from user_identities i where i.user_id = u.id and i.status = 'active' order by id limit 1) as address
    from users u where u.id = ${userId}`;
  return a ?? null;
}

function AccountRow({ label, acc, studentId, issue }: { label: string; acc: Account | null; studentId: number; issue: (id: number) => Promise<void> }) {
  const backTo = `/admin/students/${studentId}`;
  return (
    <div className="rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] font-bold text-ink">{label}</p>
        {acc ? <StatusBadge status={acc.status === "invited" ? "pending" : acc.status} label={acc.status === "invited" ? "Awaiting activation" : undefined} /> : <Badge tone="gray">No account</Badge>}
      </div>
      {acc && (
        <dl className="mt-2 grid gap-1 text-[12px]">
          {acc.address && <div className="flex flex-wrap justify-between gap-2"><dt className="text-muted">School email</dt><dd className="break-all font-mono text-ink">{acc.address}</dd></div>}
          {acc.email !== acc.address && <div className="flex flex-wrap justify-between gap-2"><dt className="text-muted">Contact email</dt><dd className="break-all text-ink">{acc.email}</dd></div>}
          <div className="flex justify-between gap-2"><dt className="text-muted">Last sign-in</dt><dd className="text-ink">{acc.last_login_at ? date(acc.last_login_at) : "Never"}</dd></div>
          {acc.status_reason && <div className="flex justify-between gap-2"><dt className="text-muted">Reason</dt><dd className="text-ink">{acc.status_reason}</dd></div>}
        </dl>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {(!acc || acc.status === "invited") && (
          <form action={issue.bind(null, studentId)}>
            <SubmitButton size="sm" variant="secondary" pendingText="Issuing…">{acc ? "New activation link" : "Create account"}</SubmitButton>
          </form>
        )}
        {acc && ["active", "locked"].includes(acc.status) && (
          <form action={setAccountStatus.bind(null, acc.id, "suspended")} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="back" value={backTo} />
            <Input name="reason" aria-label={`Reason to suspend the ${label.toLowerCase()}`} placeholder="Reason" className="h-8 w-36 text-[12px]" required minLength={3} />
            <Button size="sm" variant="ghost" className="text-coral-ink">Suspend</Button>
          </form>
        )}
        {acc && ["suspended", "disabled"].includes(acc.status) && (
          <form action={setAccountStatus.bind(null, acc.id, "active")}>
            <input type="hidden" name="back" value={backTo} />
            <Button size="sm" variant="secondary">Reactivate</Button>
          </form>
        )}
      </div>
    </div>
  );
}

/** Student profile: permanent SchoolPay ID, portal accounts for the student and family, and enrollment history. */
export async function IdentityPanel({ studentId, schoolId, sp }: { studentId: number; schoolId: number; sp: Record<string, string | string[] | undefined> }) {
  const [s] = await sql<{ uid: string; admission_no: string; status: string; user_id: number | null; guardian_user_id: number | null; children: number }[]>`
    select l.uid, s.admission_no, s.status, s.user_id, g.user_id as guardian_user_id,
      (select count(*) from students x where x.guardian_id = s.guardian_id and x.status = 'active')::int as children
    from students s join learners l on l.id = s.learner_id left join guardians g on g.id = s.guardian_id
    where s.id = ${studentId} and s.school_id = ${schoolId}`;
  if (!s) return null;
  const [studentAcc, parentAcc, years, history] = await Promise.all([
    account(s.user_id),
    account(s.guardian_user_id),
    studentEnrollments(schoolId, studentId),
    sql<{ event: string; created_at: string; school: string; from_label: string | null; to_label: string | null; from_status: string | null; to_status: string | null; effective_on: string | null; reason: string; actor: string | null }[]>`
      select e.event, e.created_at::text, e.effective_on::text, case when e.school_id = ${schoolId} then e.reason else '' end as reason, case when e.school_id = ${schoolId} then u.name end as actor, sc.name as school, fc.name || fs.name as from_label, tc.name || ts.name as to_label, e.from_status, e.to_status
      from enrollment_events e join students st on st.id = e.student_id join schools sc on sc.id = e.school_id left join users u on u.id = e.actor_id
      left join sections fs on fs.id = e.from_section_id left join classes fc on fc.id = fs.class_id
      left join sections ts on ts.id = e.to_section_id left join classes tc on tc.id = ts.class_id
      where st.learner_id = (select learner_id from students where id = ${studentId})
        and (e.school_id = ${schoolId} or e.event in ('admitted','transferred_in','readmitted'))
      order by e.created_at desc, e.id desc limit 12`,
  ]);
  const sections = s.status === "active" ? [] : await sql<{ id: number; label: string }[]>`
    select se.id, c.name || ' ' || se.name as label from sections se join classes c on c.id = se.class_id where c.school_id = ${schoolId} order by c.grade_level, se.name`;
  const token = typeof sp.activation === "string" ? sp.activation : null;
  return (
    <Card id="accounts" className="mt-5 p-5">
      <CardHeader title="Identity & portal accounts" subtitle="The SchoolPay ID never changes, even when the class, section or school changes" />
      {token && (
        <div className="mt-4">
          <Notice>
            Activation link for the {sp.for === "parent" ? "parent" : "student"} account (valid 14 days, works once). Print or share it privately:{" "}
            <a className="break-all font-mono font-semibold underline" href={`/activate?token=${token}`}>/activate?token={token}</a>
          </Notice>
        </div>
      )}
      {typeof sp.account_error === "string" && <div className="mt-4"><Notice tone="coral">{ERR[sp.account_error] ?? "That didn’t work."}</Notice></div>}
      {typeof sp.account === "string" && <div className="mt-4"><Notice>Account {sp.account === "active" ? "reactivated" : sp.account}.</Notice></div>}
      {sp.readmitted && <div className="mt-4"><Notice>Student re-admitted with the same SchoolPay ID.</Notice></div>}
      {s.status !== "active" && (
        <form action={readmitStudent.bind(null, studentId)} className="mt-4 flex flex-wrap items-end gap-2 rounded-xl border border-line p-3">
          <p className="w-full text-[12px] text-ink">This student is <b>{s.status}</b>. Re-admit keeps the same ID, admission number and history.</p>
          <Select name="section_id" aria-label="Section to re-admit into" required defaultValue="" className="h-9 w-48">
            <option value="" disabled>Choose section</option>
            {sections.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </Select>
          <SubmitButton size="sm" pendingText="Re-admitting…">Re-admit</SubmitButton>
        </form>
      )}
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl bg-surface p-4">
          <p className="text-[10px] font-bold uppercase text-muted">SchoolPay student ID</p>
          <p className="mt-1 font-mono text-[26px] font-bold tracking-wide text-ink" data-testid="student-uid">{s.uid}</p>
          <p className="mt-2 text-[11px] text-muted">Admission no. {s.admission_no}. Students sign in with this ID or their school email.</p>
        </div>
        <AccountRow label="Student account" acc={studentAcc} studentId={studentId} issue={issueStudentAccount} />
        <AccountRow label={`Parent account${s.children > 1 ? ` · ${s.children} children` : ""}`} acc={parentAcc} studentId={studentId} issue={issueParentAccount} />
      </div>
      {years.length > 0 && (
        <div className="mt-5">
          <p className="text-[12px] font-bold text-ink">Classes by year</p>
          <ul className="mt-2 flex flex-col gap-1 text-[12px]">
            {years.map((y) => (
              <li key={y.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-1.5 last:border-0">
                <span className="text-ink"><b>{y.year}</b> · {y.label ?? "No class"}{y.roll_no ? `, roll ${y.roll_no}` : ""}</span>
                <span className="flex items-center gap-2">{y.case_id && <Link href={`/admin/promotions/${y.case_id}`} className="text-[11px] font-bold text-brand hover:underline">Promotion record</Link>}<StatusBadge status={y.status} /></span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-5">
        <p className="text-[12px] font-bold text-ink">Enrollment history</p>
        <ol className="mt-2 flex flex-col gap-1 text-[12px]">
          {history.map((h, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2 border-b border-line py-1.5 last:border-0">
              <span className="text-ink">
                <span className="font-semibold">{EVENT[h.event] ?? h.event}</span>
                {(h.event === "section_changed" || h.event === "promoted") && h.from_label && h.to_label ? ` · ${h.from_label} → ${h.to_label}` : h.to_label ? ` · ${h.to_label}` : ""}
                {h.event === "status_changed" ? ` · ${h.from_status} → ${h.to_status}` : ""}
                {h.reason && <span className="block text-muted">{h.reason}</span>}
                {h.event === "transferred_in" || h.event === "admitted" ? ` · ${h.school}` : ""}
              </span>
              <span className="text-right text-muted">{date(h.effective_on ?? h.created_at)}{h.actor && <span className="block">{h.actor}</span>}</span>
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}
