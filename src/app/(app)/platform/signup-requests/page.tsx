import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { DecisionNote } from "@/components/features/decision-note";
import { Notice } from "@/components/ui/form";
import { RecordList, RecordRow } from "@/components/ui/list";
import { StatCard } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { decideSignup, saveSignupChecks } from "@/lib/actions/platform";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, date, num, todayISO } from "@/lib/format";

export const metadata: Metadata = { title: "Signup requests · School Pay" };

const ERRORS: Record<string, string> = { duplicate: "This decision was already recorded.", note: "Add a note of at least 5 characters for the applicant.", checks: "Complete all three checks before approving.", admin_email: "The applicant’s email already belongs to an account. Ask them for another email.", closed: "That request was already decided.", plan_id: "The requested plan is no longer available." };
const LABEL: Record<string, string> = { new: "Pending", ready: "Ready", needs_info: "Need info", approved: "Approved", rejected: "Rejected" };

export default async function SignupRequests({ searchParams }: PageProps<"/platform/signup-requests">) {
  await requireUser(["super_admin"]);
  const sp = await searchParams;
  const today = todayISO();
  const rows = await sql<{ id: number; school_name: string; contact_name: string; email: string; phone: string; city: string; students_estimate: number | null; plan: string | null; status: string; notes: string | null; documents_ok: boolean; domain_ok: boolean; payment_ok: boolean; decided_at: string | null; created_at: string; decided_by: string | null; provisioned_school_id: number | null }[]>`
    select r.id, r.school_name, r.contact_name, r.email, r.phone, r.city, r.students_estimate, p.name as plan, r.status, r.notes, r.documents_ok, r.domain_ok, r.payment_ok, r.decided_at::text, r.created_at::text, u.name as decided_by, r.provisioned_school_id
    from signup_requests r left join subscription_plans p on p.id = r.plan_id left join users u on u.id = r.decided_by
    order by (r.status in ('approved','rejected')), r.created_at desc`;
  const open = rows.filter((r) => !["approved", "rejected"].includes(r.status));
  const sel = rows.find((r) => r.id === Number(sp.open));
  const decided = rows.filter((r) => r.decided_at).sort((a, b) => b.decided_at!.localeCompare(a.decided_at!)).slice(0, 5);
  const month = today.slice(0, 7);
  const err = typeof sp.error === "string" ? ERRORS[sp.error] : undefined;
  const checks = sel ? [sel.documents_ok, sel.domain_ok, sel.payment_ok].filter(Boolean).length : 0;
  return (
    <>
      <PageHeader title="Signup requests" subtitle="Review new school applications before tenant provisioning" />
      {sp.decided && <div className="mb-4"><Notice>{sp.decided === "reject" ? "Request rejected." : "Applicant asked for more information."}</Notice></div>}
      {sp.email === "queued" && <Notice>Applicant email queued.</Notice>}
      {sp.email === "unavailable" && <Notice tone="amber">Applicant email unavailable.</Notice>}
      {err && <div className="mb-4"><Notice tone="coral">{err}</Notice></div>}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="New requests" value={rows.filter((r) => r.status === "new").length} note={`${rows.filter((r) => r.created_at.startsWith(today)).length} submitted today`} />
        <StatCard label="Ready to approve" value={rows.filter((r) => r.status === "ready").length} note="Checks complete" tone="blue" />
        <StatCard label="Need information" value={rows.filter((r) => r.status === "needs_info").length} note="Contact applicant" tone="amber" />
        <StatCard label="Rejected" value={rows.filter((r) => r.status === "rejected" && r.decided_at?.startsWith(month)).length} note="This month" tone="coral" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_388px]">
        <Card className="p-6">
          <CardHeader title="Request queue" subtitle={`${open.length} open · applicant verification and approval status`} />
          <RecordList empty="No signup requests.">
            {rows.map((r) => <RecordRow key={r.id} item={r.school_name} detail={`${r.city} · ${r.students_estimate ? `${num(r.students_estimate)} students` : "size not given"} · ${ago(r.created_at)}`} status={<StatusBadge status={r.status} label={LABEL[r.status]} />}
              action={<Link className="font-bold text-brand" href={`/platform/signup-requests?open=${r.id}`}>{r.status === "ready" ? "Approve" : r.status === "needs_info" ? "Contact" : ["approved", "rejected"].includes(r.status) ? "View" : "Review"} →</Link>} />)}
          </RecordList>
        </Card>
        <div className="space-y-6">
          {sel ? (
            <Card className="p-6">
              <CardHeader title={sel.school_name} subtitle={`${sel.contact_name} · ${sel.email}${sel.phone ? ` · ${sel.phone}` : ""}`} action={<Badge tone={checks === 3 ? "mint" : "amber"}>{checks}/3 checks</Badge>} />
              <dl className="mt-4 space-y-1 text-[12px]">
                {[["City", sel.city], ["Students", sel.students_estimate ? num(sel.students_estimate) : "—"], ["Requested plan", sel.plan ?? "Starter"], ["Submitted", date(sel.created_at)]].map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-muted">{k}</dt><dd className="font-bold text-ink">{v}</dd></div>)}
              </dl>
              {sel.provisioned_school_id && <Link className="mt-3 block text-sm font-bold text-brand underline" href={`/platform/schools/${sel.provisioned_school_id}`}>Open provisioned school</Link>}
              {sel.notes && <p className="mt-3 rounded-12 bg-canvas p-3 text-[12px] text-ink">{sel.notes}</p>}
              {["approved", "rejected"].includes(sel.status) ? <p className="mt-4 text-[12px] text-muted">{LABEL[sel.status]} by {sel.decided_by ?? "—"} {sel.decided_at ? ago(sel.decided_at) : ""}.</p> : (
                <>
                  <form action={saveSignupChecks.bind(null, sel.id)} className="mt-4 space-y-2 text-[12px]">
                    {sp.saved && <Notice>Checks saved.</Notice>}
                    {[["documents_ok", "Registration documents verified", sel.documents_ok], ["domain_ok", "Identity and contact confirmed", sel.domain_ok], ["payment_ok", "Billing contact and payment method", sel.payment_ok]].map(([n, l, v]) => (
                      <label key={String(n)} className="flex items-center gap-2"><input type="checkbox" name={String(n)} defaultChecked={Boolean(v)} className="size-4 accent-[var(--color-brand)]" /> {l}</label>
                    ))}
                    <SubmitButton size="sm" variant="secondary">Save checks</SubmitButton>
                  </form>
                  <form action={decideSignup.bind(null, sel.id, "approve")} className="mt-4 grid gap-2">
                    <p className="text-xs text-muted">Approval creates the school, starts a 14-day trial, and sends a principal sign-in invitation to {sel.email}.</p>
                    {checks < 3 && <p className="text-xs text-muted">Complete and save all three checks to approve.</p>}
                    <Button size="sm" disabled={checks < 3}>Approve &amp; provision</Button>
                  </form>
                  <DecisionNote action={decideSignup.bind(null, sel.id, "needs_info")} label="Request information" recipient={sel.email}
                    subject="More information needed for School Pay signup" message={`Dear ${sel.contact_name}, `} />
                  <DecisionNote action={decideSignup.bind(null, sel.id, "reject")} label="Reject request" recipient={sel.email}
                    subject="School Pay signup decision" message={`Dear ${sel.contact_name}, `} danger />
                </>
              )}
            </Card>
          ) : (
            <Card className="p-6">
              <CardHeader title="Approval checklist" subtitle="Pick a request to review it" />
              <ol className="mt-3 space-y-2 text-[12px] text-muted"><li>1. Identity and contact</li><li>2. Registration documents</li><li>3. Billing contact</li><li>4. Provision tenant and principal</li><li>5. 14-day trial licence starts</li></ol>
            </Card>
          )}
          <Card className="p-6">
            <CardHeader title="Recent decisions" />
            <ul className="mt-3 space-y-2 text-[12px]">
              {decided.length === 0 && <li className="text-muted">No decisions yet.</li>}
              {decided.map((r) => <li key={r.id} className="flex justify-between gap-2"><span className="text-ink">{r.school_name} {LABEL[r.status].toLowerCase()}</span><span className="text-muted">{ago(r.decided_at!)}</span></li>)}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
