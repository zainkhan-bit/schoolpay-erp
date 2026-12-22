import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge, type Tone } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FilterBar, filterHref, FilterSelect, rangeChip, rangeParams } from "@/components/ui/filter-bar";
import { Input, Label, Notice, Select } from "@/components/ui/form";
import { Pager } from "@/components/ui/pager";
import { UploadLink } from "@/components/features/upload-link";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { DataTable, type Column } from "@/components/ui/table";
import { Tabs } from "@/components/ui/tabs";
import { decideRefund, reconcilePayments } from "@/lib/actions/finance";
import { recheckByStaff, rejectTransferByStaff, resolveByStaff, verifyTransfer } from "@/lib/actions/online-payments";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, date, dateTime, pkrExact as pkr } from "@/lib/format";
import { EXCEPTIONS, RESOLUTIONS, type Resolution } from "@/lib/online-payments";
import { can } from "@/lib/permissions";
import { ATTEMPT_STATES, BASES, CHANNELS, PAYMENT_STATES, readRecon, reconAttempts, reconCounts, reconExceptions, reconPayments, reconTransfers, TRANSFER_STATES, VIEWS, type AttemptRow, type ExceptionRow, type ReconRow } from "@/lib/queries/reconciliation";
import { pageParam } from "@/lib/school-filters";

export const metadata: Metadata = { title: "Payment reconciliation · School Pay" };
const PATH = "/accountant/reconciliation", SIZE = 50;

const ERR: Record<string, string> = {
  select: "Select at least one transaction.", own_refund: "You requested this refund, so another accountant or the administrator must approve it.",
  busy: "Too many checks in a short time. Wait a few minutes.", unreachable: "The provider could not be reached or its answer could not be trusted, so nothing was changed.",
  reason: "Give a reason of at least 5 characters.", action: "Choose what to do with this exception.", done: "Someone already dealt with that exception.",
  refunding: "A refund for this money is still open. Finish or reject the refund first.", nothing_due: "This student has no other open invoice to put the money towards. Refund it instead.",
  transfer_done: "Someone already dealt with that transfer.", transfer_used: "This reference has already been posted. Check the receipt shown next to it before you decide.",
  balance_changed: "The invoice balance changed since you opened the page. Check the new balance, then confirm again.", transfer_amount: "Enter the amount that reached the account.",
  transfer_reference: "Enter the transaction reference from the account record, 4 to 40 characters.", transfer_date: "Enter the day the money arrived. It can’t be in the future.", transfer_unchecked: "Confirm that you found the transfer in the school’s own record.",
  no_receipt: "There is no completed receipt to reverse.",
};
const REFUND: Record<string, string> = { approved: "Refund approved and posted.", confirmed: "The provider confirmed the refund and it was posted.", rejected: "Refund rejected.", manual: "Refund approved. Make it in the provider’s portal and record its reference on the Refunds page.",
  failed: "The provider did not make the refund. See the Refunds page.", unknown: "The provider did not answer clearly. Check the refund on the Refunds page before sending it again." };
const STATUS: Record<string, { tone: Tone; label: string }> = {
  created: { tone: "gray", label: "Not started" }, processing: { tone: "amber", label: "Awaiting confirmation" }, review: { tone: "coral", label: "Under review" }, succeeded: { tone: "mint", label: "Paid" },
  failed: { tone: "coral", label: "Failed" }, cancelled: { tone: "gray", label: "Cancelled" }, expired: { tone: "gray", label: "Expired" },
};
const MANUAL: Record<string, string> = { created: "Reference not sent", processing: "Awaiting verification", failed: "Rejected" };
const ACTION: Record<Resolution, string> = { apply: "Use for the student’s other open invoices", refund: "Refund it to the payer", post: "Accept it and post the confirmed amount", reverse: "Reverse the receipt and reopen the invoice", close: "Close without changing the books" };
const channel = (m: string) => CHANNELS[m] ?? (m || "—");

export default async function Reconciliation({ searchParams }: PageProps<"/accountant/reconciliation">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const sp = await searchParams;
  const f = await readRecon(user.schoolId, sp), page = pageParam(sp);
  const [counts, providers, handle, collect] = await Promise.all([
    reconCounts(user.schoolId), sql<{ provider: string }[]>`select gateway as provider from payment_intents where school_id = ${user.schoolId} union select gateway from payments where school_id = ${user.schoolId} and gateway <> '' order by 1`, can(user, "fees.refund"), can(user, "fees.collect"),
  ]);
  const params = { view: f.view === "payments" ? undefined : f.view, basis: f.basis === "settled" ? "settled" : undefined, state: f.state, provider: f.provider, method: f.method, student: f.student, invoice: f.invoice, q: f.q, ...rangeParams(f.range, f.view === "exceptions" || f.view === "transfers" ? "all" : "this_month") };
  const here = filterHref(PATH, { ...params, page: page > 1 ? page : undefined });
  const states = f.view === "attempts" ? ATTEMPT_STATES : f.view === "transfers" ? TRANSFER_STATES : f.view === "exceptions" ? ([["resolved", "Resolved"]] as const) : PAYMENT_STATES;
  const bar = (total: number, noun: [string, string], note?: string) => (
    <FilterBar path={PATH} clearHref={f.view === "payments" ? PATH : `${PATH}?view=${f.view}`} filter={f.range} rangeLabel={f.view === "payments" ? BASES.find(([k]) => k === f.basis)![1] : f.view === "attempts" ? "Started" : f.view === "transfers" ? "Submitted" : "Raised"} params={params} total={total} noun={noun} note={note}
      search={{ label: "Reference", value: f.q, placeholder: "Provider or payment reference" }}
      chips={[rangeChip(f.range, f.basis === "settled" ? "Settled" : f.view === "payments" ? "Collected" : "Date"), f.q && { label: `Reference: ${f.q}`, keys: ["q"] }, f.student && { label: `Student: ${f.student}`, keys: ["student"] }, f.invoice && { label: `Invoice: ${f.invoice}`, keys: ["invoice"] },
        f.state && { label: states.find(([k]) => k === f.state)?.[1] ?? f.state, keys: ["state"] }, f.provider && { label: f.provider, keys: ["provider"] }, f.method && { label: channel(f.method), keys: ["method"] }]}>
      {f.view !== "payments" && <input type="hidden" name="view" value={f.view} />}
      <div><Label htmlFor="student">Student</Label><Input id="student" name="student" defaultValue={f.student} data-applied={f.student ?? ""} placeholder="Name or admission no." maxLength={80} className="w-[170px]" /></div>
      <div><Label htmlFor="invoice">Invoice</Label><Input id="invoice" name="invoice" defaultValue={f.invoice} data-applied={f.invoice ?? ""} placeholder="INV-…" maxLength={80} className="w-[140px]" /></div>
      <FilterSelect label="Status" name="state" value={f.state} width="w-[180px]" options={[["", f.view === "exceptions" ? "Open" : f.view === "transfers" ? "Awaiting verification" : "Any status"], ...states]} />
      <FilterSelect label="Provider" name="provider" value={f.provider} options={[["", "Any provider"], ...providers.map((p) => [p.provider, p.provider] as const)]} />
      {f.view !== "exceptions" && <FilterSelect label="Payment method" name="method" value={f.method} width="w-[170px]" options={[["", "Any method"], ...Object.entries(CHANNELS)]} />}
      {f.view === "payments" && <FilterSelect label="Dates are" name="basis" value={f.basis === "settled" ? "settled" : ""} options={[["", "Collection dates"], ["settled", "Settlement dates"]]} />}
    </FilterBar>
  );
  return (
    <>
      <PageHeader title="Payment reconciliation" subtitle="Match provider transactions to invoices" actions={<><ButtonLink href="/accountant/reconciliation/trace" size="sm" variant="secondary">Trace a payment</ButtonLink><ButtonLink href="/accountant/reconciliation/import" size="sm" variant="secondary">Import bank statement</ButtonLink>{(f.view === "payments" || f.view === "attempts") && <ButtonLink href={filterHref(`${PATH}/export`, params)} prefetch={false} size="sm" variant="secondary">Export statement</ButtonLink>}</>} />
      <div className="mb-4 space-y-3 empty:hidden">
        {counts.late > 0 && <Notice tone="amber">{counts.late} online payment{counts.late === 1 ? " is" : "s are"} still waiting for a check that should have run by now. Open <Link href={`${PATH}?view=attempts&state=open&range=all`} className="font-bold underline">Payment attempts</Link> and choose Check with provider. If this keeps showing, tell SchoolPay support that the payment check job has stopped.</Notice>}
        {sp.reconciled && <Notice>{sp.reconciled} payment(s) marked as matched with the provider statement.</Notice>}
        {typeof sp.error === "string" && <Notice tone="coral">{ERR[sp.error] ?? "Something went wrong. Try again."}</Notice>}
        {typeof sp.refund === "string" && REFUND[sp.refund] && <Notice tone={["failed", "unknown", "manual"].includes(sp.refund) ? "amber" : "mint"}>{REFUND[sp.refund]}</Notice>}
        {typeof sp.rechecked === "string" && STATUS[sp.rechecked] && <Notice tone={sp.rechecked === "succeeded" ? "mint" : "amber"}>The provider was asked just now. Status: {STATUS[sp.rechecked].label.toLowerCase()}.</Notice>}
        {typeof sp.done === "string" && <Notice>{sp.done.slice(0, 200)}</Notice>}
      </div>
      <div className="mb-6"><Tabs current={f.view} items={VIEWS.map(([value, label]) => ({ value, label, href: value === "payments" ? PATH : `${PATH}?view=${value}`, count: value === "exceptions" ? counts.exceptions : value === "transfers" ? counts.transfers : value === "refunds" ? counts.refunds : value === "attempts" ? counts.open_attempts : undefined }))} /></div>
      {f.view === "payments" && <Payments />}
      {f.view === "transfers" && <Transfers />}
      {f.view === "attempts" && <Attempts />}
      {f.view === "exceptions" && <Exceptions />}
      {f.view === "refunds" && <Refunds />}
    </>
  );

  async function Payments() {
    const { rows, totals: t } = await reconPayments(user.schoolId, f, page, SIZE);
    const columns: Column<ReconRow>[] = [
      { key: "x", header: <span className="sr-only">Select</span>, cell: (r) => <input type="checkbox" name="payment" value={r.id} disabled={r.reconciled || r.status !== "completed"} aria-label={`Select ${r.receipt_no}`} /> },
      { key: "r", header: "Reference", cell: (r) => <><span className="font-bold break-all">{r.reference || r.receipt_no}</span><span className="block text-[11px] text-muted"><Link href={`/receipts/${r.receipt_no}`} className="hover:text-brand">{r.receipt_no}</Link>{r.order_ref && ` · ${r.order_ref}`}</span></> },
      { key: "s", header: "Student", cell: (r) => <>{r.student}<span className="block text-[11px] text-muted">{r.invoice_no ?? "No invoice"}</span></> },
      { key: "m", header: "Method", cell: (r) => <>{r.gateway ?? "Bank"}<span className="block text-[11px] text-muted">{r.account ?? channel(r.channel)}{r.mode === "demo" ? " · demo" : r.mode === "sandbox" ? " · sandbox" : ""}</span></> },
      { key: "c", header: "Collected", align: "right", cell: (r) => <><span className="font-bold">{pkr(r.amount)}</span><span className="block text-[11px] text-muted">{date(r.received_at)}</span></> },
      { key: "f", header: "Gateway fee", align: "right", cell: (r) => r.fee === null ? <span className="text-muted">—</span> : pkr(r.fee) },
      { key: "n", header: "Net settled", align: "right", cell: (r) => r.net === null ? <span className="text-muted">—</span> : pkr(r.net) },
      { key: "d", header: "Settlement", cell: (r) => r.settled_on ? <><Badge tone="mint">{r.mode === "manual" ? "In account" : "Settled"}</Badge><span className="block text-[11px] text-muted">{date(r.settled_on + "T12:00:00")}</span></> : r.attempt_id && r.mode !== "demo" ? <Badge tone="amber">Awaiting</Badge> : <span className="text-muted">Not reported</span> },
      { key: "st", header: "Status", cell: (r) => <>{r.status !== "completed" ? <StatusBadge status={r.status} /> : <Badge tone={r.reconciled ? "mint" : r.invoice_no ? "amber" : "coral"}>{r.reconciled ? "Matched" : r.invoice_no ? "Not matched" : "No invoice"}</Badge>}{r.refunded > 0 && r.status === "completed" && <span className="block text-[11px] text-muted">{pkr(r.refunded)} refunded</span>}</> },
    ];
    return (
      <>
        <div className="mb-6"><StatGrid>
          <StatCard label="Collected" value={pkr(t.collected)} note={t.refunded ? `${pkr(t.refunded)} refunded since` : `${t.count} transaction${t.count === 1 ? "" : "s"}`} />
          <StatCard label="Gateway fees" value={t.fee_known ? pkr(t.fee) : "—"} note={t.fee_known ? `Known for ${t.fee_known} payment${t.fee_known === 1 ? "" : "s"}` : "Import the provider’s settlement report"} tone="amber" />
          <StatCard label="Net settled" value={t.fee_known ? pkr(t.net) : "—"} note={`${pkr(t.unsettled)} awaiting settlement`} tone="blue" />
          <StatCard label="Not matched" value={pkr(t.unmatched_value)} note={counts.held > 0 ? `${pkr(counts.held)} held as excess` : `${t.unmatched} to match`} tone={t.unmatched ? "coral" : "brand"} />
        </StatGrid></div>
        <Card className="p-6">
          <CardHeader title="Transactions" subtitle="Money families paid online or through the bank" />
          {bar(t.count, ["transaction", "transactions"], f.basis === "settled" ? "Showing payments by the day the provider paid the school." : "Showing payments by the day the family paid. The settlement column shows when the provider paid the school.")}
          <form action={reconcilePayments} className="mt-4">
            <input type="hidden" name="back" value={here} />
            <DataTable caption="Transactions" rows={rows} rowKey={(r) => r.id} columns={columns} empty="No transactions match these filters." />
            {rows.some((r) => !r.reconciled && r.status === "completed") && <div className="mt-4"><SubmitButton pendingText="Matching…">Reconcile selected</SubmitButton></div>}
          </form>
          <Pager page={page} pageSize={SIZE} total={t.count} params={params} path={PATH} />
        </Card>
      </>
    );
  }

  async function Attempts() {
    const rows = await reconAttempts(user.schoolId, f, page, SIZE), total = rows[0]?.count ?? 0;
    const columns: Column<AttemptRow>[] = [
      { key: "r", header: "Payment reference", cell: (r) => <><span className="font-bold break-all">{r.reference}</span><span className="block text-[11px] text-muted">{r.transfer_ref ? `Transfer ${r.transfer_ref} · ` : r.provider_ref && r.provider_ref !== r.reference ? `Provider ${r.provider_ref} · ` : ""}{dateTime(r.created_at)}</span></> },
      { key: "s", header: "Student", cell: (r) => <>{r.student}<span className="block text-[11px] text-muted">{r.invoice_no}</span></> },
      { key: "m", header: "Method", cell: (r) => <>{r.gateway}<span className="block text-[11px] text-muted">{r.account ? `${r.account} · ` : ""}{r.mode === "demo" ? "Demo" : `${channel(r.method)}${r.mode === "sandbox" ? " · sandbox" : ""}`}</span></> },
      { key: "a", header: "Amount", align: "right", cell: (r) => <><span className="font-bold">{pkr(r.amount)}</span>{r.confirmed_amount !== null && r.confirmed_amount !== r.amount && <span className="block text-[11px] text-coral-ink">{pkr(r.confirmed_amount)} confirmed</span>}</> },
      { key: "st", header: "Status", cell: (r) => <><Badge tone={(STATUS[r.status] ?? STATUS.created).tone}>{(r.mode === "manual" && MANUAL[r.status]) || (STATUS[r.status] ?? STATUS.created).label}</Badge>{r.set_aside && <span className="block text-[11px] text-muted">The payer chose another method</span>}{r.provider_says_paid && <span className="block text-[11px] font-bold text-coral-ink">Provider reported it paid; awaiting posting</span>}
        {r.receipt_no ? <Link href={`/receipts/${r.receipt_no}`} className="block text-[11px] text-brand">{r.receipt_no}</Link> : r.provider_message && <span className="block max-w-[220px] text-[11px] text-muted">{r.provider_message}{r.provider_code ? ` (${r.provider_code})` : ""}</span>}</> },
      { key: "k", header: "Last checked", cell: (r) => r.mode === "demo" || r.mode === "manual" ? <span className="text-muted">—</span> : <>{r.checked_at ? ago(r.checked_at) : "Never"}{r.next_check_at && r.status !== "succeeded" && <span className="block text-[11px] text-muted">Next {dateTime(r.next_check_at)}</span>}</> },
      { key: "x", header: "Action", align: "right", cell: (r) => r.mode === "manual" ? r.status === "processing" && <ButtonLink size="sm" variant="secondary" href={`${PATH}?view=transfers&q=${r.reference}`}>Verify</ButtonLink> : handle && r.mode !== "demo" && r.status !== "created" ? <form action={recheckByStaff.bind(null, r.id, here)}><SubmitButton size="sm" variant="secondary" pendingText="Checking…">Check with provider</SubmitButton></form> : null },
    ];
    return (
      <Card className="p-6">
        <CardHeader title="Payment attempts" subtitle="Every checkout and transfer a family started, paid or not. Only confirmed ones become receipts." />
        {bar(total, ["attempt", "attempts"])}
        <div className="mt-4"><DataTable caption="Payment attempts" rows={rows} rowKey={(r) => r.id} columns={columns} empty="No payment attempts match these filters." /></div>
        <Pager page={page} pageSize={SIZE} total={total} params={params} path={PATH} />
      </Card>
    );
  }

  async function Transfers() {
    const rows = await reconTransfers(user.schoolId, f, page, SIZE), total = rows[0]?.count ?? 0;
    return (
      <Card className="p-6">
        <CardHeader title="Transfers to verify" subtitle="Find each transfer in the school’s own bank or wallet record before you confirm it. A screenshot is not proof." />
        {bar(total, ["transfer", "transfers"])}
        <ul className="mt-4 divide-y divide-line">
          {rows.length === 0 && <li className="py-6 text-center text-[13px] text-muted">{f.state ? "No transfers match these filters." : "No transfers are waiting."}</li>}
          {rows.map((r) => (
            <li key={r.id} data-transfer={r.reference} className="grid gap-5 py-5 text-[13px] lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
              <div>
                <p className="flex flex-wrap items-center gap-2 font-bold text-ink">{pkr(r.amount)} · {r.student}<Badge tone={STATUS[r.status].tone}>{MANUAL[r.status] ?? "Confirmed"}</Badge></p>
                <dl className="mt-2 grid grid-cols-[130px_1fr] gap-y-1">
                  <dt className="text-muted">Transaction reference</dt><dd className="font-bold break-all text-ink">{r.transfer_ref}</dd>
                  <dt className="text-muted">Receiving account</dt><dd>{r.gateway}{r.account ? `, ${r.account}` : ""}</dd>
                  <dt className="text-muted">Invoice</dt><dd><Link href={`/invoices/${r.invoice_no}`} className="font-bold text-brand">{r.invoice_no}</Link>, {pkr(r.balance)} left to pay</dd>
                  <dt className="text-muted">Sent</dt><dd>{date(`${r.transferred_on}T12:00:00`)}, submitted {ago(r.sent_at)}{r.payer ? ` by ${r.payer}` : ""}</dd>
                  <dt className="text-muted">Payment reference</dt><dd>{r.reference}</dd>
                  <dt className="text-muted">Proof</dt><dd>{r.proof ? <UploadLink href={`${PATH}/proof/${r.id}`} name={r.proof} status={r.proof_status} removed={r.proof_removed} /> : "None attached"}</dd>
                </dl>
                {r.status === "processing" && r.matches.length > 0 && <div className="mt-3"><Notice tone="coral">{r.matches.some((m) => m.posted) ? "This reference was already posted" : "The same reference was also submitted"}: {r.matches.map((m) => m.label).join(", ")}.</Notice></div>}
                {r.status === "processing" && r.balance < r.amount && <div className="mt-3"><Notice tone="amber">{r.balance > 0 ? `Only ${pkr(r.balance)} is left on this invoice.` : "This invoice was settled another way."} If the money arrived, confirm it. The part above the balance is held under Exceptions.</Notice></div>}
              </div>
              {r.status !== "processing" ? <p className="text-[12px] text-muted">{r.receipt_no ? <Link href={`/receipts/${r.receipt_no}`} className="font-bold text-brand">{r.receipt_no}</Link> : r.provider_message}{r.confirmed_amount !== null && ` · ${pkr(r.confirmed_amount)} received ${r.settled_on ? date(`${r.settled_on}T12:00:00`) : ""}`}{r.verifier && ` · ${r.verifier}, ${dateTime(r.verified_at!)}`}</p>
                : !collect ? <p className="text-[12px] text-muted">You need the fee collection permission to verify transfers.</p> : (
                  <div className="space-y-4">
                    <form action={verifyTransfer.bind(null, r.id)} className="grid gap-3 sm:grid-cols-2">
                      <input type="hidden" name="balance" value={r.balance} />
                      <div><Label htmlFor={`amount-${r.id}`}>Amount received</Label><Input id={`amount-${r.id}`} name="amount" type="number" min="0.01" step="0.01" defaultValue={r.amount} required /></div>
                      <div><Label htmlFor={`day-${r.id}`}>Received on</Label><Input id={`day-${r.id}`} name="received_on" type="date" defaultValue={r.transferred_on} required /></div>
                      <div className="sm:col-span-2"><Label htmlFor={`ref-${r.id}`}>Reference in the account record</Label><Input id={`ref-${r.id}`} name="reference" defaultValue={r.transfer_ref} minLength={4} maxLength={40} required /></div>
                      <label className="flex items-start gap-2 text-[12px] font-bold text-ink sm:col-span-2"><input type="checkbox" name="checked" required className="mt-[2px]" /> I found this transfer in the school’s {r.method === "bank_transfer" ? "bank" : "wallet"} record.</label>
                      <div><SubmitButton pendingText="Posting…">Confirm and issue receipt</SubmitButton></div>
                    </form>
                    <form action={rejectTransferByStaff.bind(null, r.id)} className="flex gap-2 border-t border-line pt-4">
                      <Input name="reason" aria-label={`Reason for rejecting ${r.transfer_ref}`} placeholder="Reason, sent to the family" minLength={5} maxLength={200} required /><SubmitButton variant="secondary" pendingText="Rejecting…">Reject</SubmitButton>
                    </form>
                  </div>
                )}
            </li>
          ))}
        </ul>
        <Pager page={page} pageSize={SIZE} total={total} params={params} path={PATH} />
      </Card>
    );
  }

  async function Exceptions() {
    const rows = await reconExceptions(user.schoolId, f, page, SIZE), total = rows[0]?.count ?? 0;
    const options = (r: ExceptionRow) => RESOLUTIONS[r.kind].filter((a) => (a !== "apply" || r.other_due > 0) && (a !== "reverse" || r.receipt_no));
    return (
      <Card className="p-6">
        <CardHeader title="Exceptions" subtitle="Confirmed money that could not simply be posted, and reports that change a posted payment" />
        {bar(total, ["exception", "exceptions"])}
        <ul className="mt-4 divide-y divide-line">
          {rows.length === 0 && <li className="py-6 text-center text-[13px] text-muted">{f.state === "resolved" ? "No resolved exceptions match these filters." : "Nothing needs review."}</li>}
          {rows.map((r) => (
            <li key={r.id} className="grid gap-4 py-4 text-[13px] lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
              <div>
                <p className="font-bold text-ink">{EXCEPTIONS[r.kind]}{r.amount !== null && ` · ${pkr(r.amount)}`}</p>
                <p className="mt-1 text-muted">{r.detail}</p>
                <p className="mt-1 text-[12px] text-muted">{[r.provider, r.reference, r.student, r.invoice_no, r.receipt_no].filter(Boolean).join(" · ")} · {dateTime(r.created_at)}</p>
              </div>
              {r.status === "resolved" ? <p className="text-[12px] text-muted"><Badge tone="mint">Resolved</Badge> {r.resolution.replace(":", ": ").replace(/,/g, ", ")}. {r.reason}{r.resolver ? ` (${r.resolver}, ${dateTime(r.resolved_at!)})` : ""}</p>
                : r.refund_status ? <p className="text-[12px] text-muted"><Badge tone="amber">Refund {r.refund_status}</Badge> <Link href="/accountant/refunds" className="font-bold text-brand">Open refunds</Link></p>
                : !handle ? <p className="text-[12px] text-muted">You need the refund permission to resolve this.</p> : (
                  <form action={resolveByStaff.bind(null, r.id)} className="grid gap-2">
                    <Select name="action" aria-label={`What to do with exception ${r.reference}`} required defaultValue=""><option value="" disabled>Choose what to do</option>{options(r).map((a) => <option key={a} value={a}>{ACTION[a]}</option>)}</Select>
                    <div className="flex gap-2"><Input name="reason" aria-label={`Reason for ${r.reference}`} placeholder="Reason (kept in the audit log)" minLength={5} maxLength={300} required /><SubmitButton>Resolve</SubmitButton></div>
                  </form>
                )}
            </li>
          ))}
        </ul>
        <Pager page={page} pageSize={SIZE} total={total} params={params} path={PATH} />
      </Card>
    );
  }

  async function Refunds() {
    const rows = await sql<{ id: number; amount: number; reason: string; status: string; requested_by: number | null; label: string; student: string | null; created_at: string }[]>`
      select r.id, r.amount, r.reason, r.status, r.requested_by, coalesce(p.receipt_no, 'Held money ' || e.reference) as label, s.full_name as student, r.created_at::text from refunds r left join payments p on p.id = r.payment_id
      left join payment_exceptions e on e.id = r.exception_id left join payment_intents a on a.id = e.intent_id left join invoices i on i.id = a.invoice_id left join students s on s.id = coalesce(p.student_id, i.student_id)
      where r.school_id = ${user.schoolId} and (r.status = 'pending' or (r.status = 'approved' and r.provider_status <> '')) order by r.created_at`;
    return (
      <Card className="p-6" id="refunds">
        <CardHeader title="Refund review" subtitle="Refunds of online payments are booked when the provider confirms them" action={<ButtonLink href="/accountant/refunds" size="sm" variant="secondary">All refunds</ButtonLink>} />
        <ul className="mt-4 divide-y divide-line">
          {rows.length === 0 && <li className="py-3 text-[13px] text-muted">No refunds waiting.</li>}
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[13px]">
              <div><p className="font-bold text-ink">{pkr(r.amount)} · {r.student ?? "Unknown student"}</p><p className="text-[12px] text-muted">{r.label} · {r.reason}</p></div>
              {r.status === "approved" ? <ButtonLink href="/accountant/refunds" size="sm" variant="secondary">Finish refund</ButtonLink> : r.requested_by === user.id && user.role !== "school_admin" ? <span className="text-[12px] text-muted">Needs another approver</span> : handle && (
                <div className="flex gap-2"><form action={decideRefund.bind(null, r.id, "approved", PATH)}><SubmitButton size="sm" pendingText="Working…">Approve</SubmitButton></form><form action={decideRefund.bind(null, r.id, "rejected", PATH)}><SubmitButton size="sm" variant="secondary" pendingText="Working…">Reject</SubmitButton></form></div>
              )}
            </li>
          ))}
        </ul>
      </Card>
    );
  }
}
