import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input, Label, Notice } from "@/components/ui/form";
import { Pager } from "@/components/ui/pager";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { DataTable } from "@/components/ui/table";
import { approveFeeMonth, reopenFeeMonth, returnFeeMonth, submitFeeMonth } from "@/lib/actions/month-close";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { date, dateTime, pkrExact as pkr } from "@/lib/format";
import { computeMonth, history, mayApproveMonth, monthRows, versionDetail, versions } from "@/lib/month-close";
import { blocks, changed, isLine, isMonth, ISSUES, lastDay, LINES, MONEY, MONTH_STATUS, monthLabel, netReceived, notYet, RECEIVABLE, rollForward, SETTLEMENT, type Figures, type Issue, type LineKey } from "@/lib/month-close-core";
import { can } from "@/lib/permissions";
import { pageParam, schoolClock } from "@/lib/school-filters";

export const metadata: Metadata = { title: "Month-end close · School Pay" };
const SIZE = 50;
const ERR: Record<string, string> = {
  blocked: "Settle the issues marked “Must be settled” first.", reason: "Give a reason of at least 5 characters for each issue that is carried forward.", state: "Someone else already changed this month. This is how it stands now.",
  changed: "The figures changed after they were sent for review, for example because a settlement was imported. Nothing was approved. Return the month, so it can be checked and sent again.", self: "Someone other than the person who prepared the month has to do this.", order: "A later month is already in review or closed. Reopen that one first.", not_yet: "This month can’t be sent for review yet.",
};
const DONE: Record<string, string> = { submitted: "Sent for review. The administrator has been told.", approved: "Approved and closed. These figures are kept as they are.", returned: "Back to draft.", reopened: "Reopened. The approved figures stay available below." };
const EVENT: Record<string, string> = { submitted: "Sent for review", returned: "Returned", withdrawn: "Taken back", approved: "Approved and closed", reopened: "Reopened" };
const day = (d: string) => date(`${d}T12:00:00`);

export default async function FeeMonth({ params, searchParams }: PageProps<"/accountant/month-end/[month]">) {
  const user = await requireSchoolUser(["accountant", "school_admin"]);
  const month = (await params).month, sp = await searchParams;
  if (!isMonth(month)) notFound();
  const [months, { today, timezone }, live, prepare] = await Promise.all([monthRows(user.schoolId), schoolClock(user.schoolId), computeMonth(user.schoolId, month), can(user, "fees.collect")]);
  if (month > today.slice(0, 7)) notFound();
  const row = months.find((m) => m.month === month), status = row?.status ?? "draft", [old, events] = row ? await Promise.all([versions(user.schoolId, row.id), history(user.schoolId, row.id)]) : [[], []];
  // A closed month shows what was approved. ?version=2 shows that version, ?version=now the books as they are today.
  const picked = sp.version === "now" ? null : old.find((v) => String(v.version) === sp.version) ?? (status === "closed" ? old[0] : null);
  const f: Figures = picked?.figures ?? live.figures, issues: Issue[] = picked?.issues ?? live.issues, carried = picked?.carried ?? row?.carried ?? {};
  const path = `/accountant/month-end/${month}`, keep = sp.version ? `&version=${encodeURIComponent(String(sp.version))}` : "";
  const line = typeof sp.line === "string" && isLine(sp.line) ? sp.line : null;
  const early = notYet(month, today, months), stuck = live.issues.filter(blocks), later = live.issues.filter((i) => !blocks(i));
  const approver = status === "ready" && (await mayApproveMonth(user, row!.prepared_by)), stale = status === "ready" && live.fingerprint !== row!.fingerprint;
  const drift = old[0] ? changed(old[0].figures, live.figures) : [], badge = status === "draft" && !row ? (month === today.slice(0, 7) ? "running" : "open") : status;
  const Lines = ({ keys, total }: { keys: readonly LineKey[]; total?: LineKey }) => (
    <table className="mt-3 w-full text-[13px]"><tbody>
      {keys.map((k) => (
        <tr key={k} data-line={k} className={`border-b border-line ${k === total || k === "opening" ? "font-bold" : ""}`}>
          <th scope="row" className="py-2 pr-3 text-left font-[inherit]"><Link href={`${path}?line=${k}${keep}#entries`} className="text-ink hover:text-brand">{LINES[k][0]}</Link><span className="block text-[11px] font-normal text-muted">{LINES[k][1]}</span></th>
          <td className="py-2 text-right text-[11px] font-normal whitespace-nowrap text-muted">{f[k]?.count ?? 0}</td>
          <td className="py-2 pl-4 text-right whitespace-nowrap">{pkr(f[k]?.amount ?? 0)}</td>
        </tr>
      ))}
    </tbody></table>
  );
  return (
    <>
      <PageHeader title={`Fee month ${monthLabel(month)}`} subtitle={`1 to ${Number(lastDay(month).slice(8))} ${monthLabel(month)}, ${picked?.timezone ?? timezone} time`} actions={<><ButtonLink href="/accountant/month-end" size="sm" variant="secondary">All months</ButtonLink><ButtonLink href={`${path}/export${picked ? `?version=${picked.version}` : ""}`} prefetch={false} size="sm" variant="secondary">Export to Excel</ButtonLink></>} />
      <div className="mb-4 space-y-3 empty:hidden">
        {typeof sp.error === "string" && <Notice tone="coral">{ERR[sp.error] ?? "Something went wrong. Try again."}{typeof sp.detail === "string" ? ` ${sp.detail.slice(0, 200)}` : ""}</Notice>}
        {typeof sp.done === "string" && DONE[sp.done] && <Notice>{DONE[sp.done]}</Notice>}
        {stale && <Notice tone="amber">The books changed after this month was sent for review. Return it, so it can be checked and sent again.</Notice>}
        {picked && drift.length > 0 && picked.version === old[0].version && <Notice tone="amber">The books show other figures for this month today: {drift.map((d) => `${d.label} ${pkr(d.before)}, now ${pkr(d.after)}`).join("; ")}. The approved figures below don’t change. <Link href={`${path}?version=now`} className="font-bold underline">Show today’s figures</Link></Notice>}
      </div>
      <div className="mb-6 flex flex-wrap items-center gap-3 text-[13px]" data-month-status={badge}>
        <Badge tone={MONTH_STATUS[badge].tone}>{MONTH_STATUS[badge].label}</Badge>
        {picked ? <span className="text-muted">Version {picked.version}. Prepared by {picked.prepared_name}, {dateTime(picked.prepared_at)}. Approved by {picked.approved_name}, {dateTime(picked.approved_at)}.</span> : <span className="text-muted">{status === "ready" ? `Prepared by ${row!.preparer}, ${dateTime(row!.prepared_at!)}.` : "Figures from the books as they are now. Not approved."}</span>}
      </div>
      <div className="mb-6"><StatGrid>
        <StatCard label="Owed at the start" value={pkr(f.opening.amount)} note={`${f.opening.count} invoices`} />
        <StatCard label="Collected" value={pkr(-f.collections.amount)} note={`${f.collections.count} receipts`} />
        <StatCard label="Owed at the end" value={pkr(f.closing.amount)} note={`${pkr(f.overdue.amount)} of it overdue`} tone="coral" />
        <StatCard label="Open issues" value={issues.reduce((s, i) => s + i.count, 0)} note={issues.some(blocks) ? "Some must be settled" : issues.length ? "Can be carried forward" : "Nothing is open"} tone="amber" />
      </StatGrid></div>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="p-6"><CardHeader title="What families owe" subtitle="Choose a line to see its entries" /><Lines keys={Object.keys(RECEIVABLE) as LineKey[]} total="closing" />
          <p className="mt-3 text-[12px] text-muted">{rollForward(f).agrees ? "The start plus everything that happened in the month is the end." : "These lines don’t add up. See the issues below."}</p></Card>
        <div className="space-y-6">
          <Card className="p-6"><CardHeader title="Money received" subtitle="What came in and went out, by the day of the receipt" /><Lines keys={Object.keys(MONEY) as LineKey[]} />
            <p className="mt-3 flex justify-between text-[13px] font-bold text-ink"><span>Net received</span><span data-net>{pkr(netReceived(f))}</span></p></Card>
          <Card className="p-6"><CardHeader title="Gateways and the bank" subtitle="Gateways pay the school later than families pay them, so these dates differ" /><Lines keys={Object.keys(SETTLEMENT) as LineKey[]} /></Card>
        </div>
      </div>
      {line && <Entries k={line} />}
      <Card className="mt-6 p-6" id="issues">
        <CardHeader title="Open at the end of the month" subtitle="What must be settled before the close, and what may be carried forward with a reason" />
        <ul className="mt-3 divide-y divide-line">
          {issues.length === 0 && <li className="py-4 text-[13px] text-muted">Nothing is open.</li>}
          {issues.map((i) => (
            <li key={i.key} data-issue={i.key} className="py-4 text-[13px]">
              <p className="flex flex-wrap items-center gap-2 font-bold text-ink">{ISSUES[i.key][1]} · {i.count}{i.amount ? ` · ${pkr(i.amount)}` : ""}<Badge tone={blocks(i) ? "coral" : "amber"}>{blocks(i) ? "Must be settled" : "Can be carried forward"}</Badge></p>
              <p className="mt-1 text-[12px] text-muted">{ISSUES[i.key][2]}</p>
              {(picked || status === "ready") && carried[i.key] && <p className="mt-1 text-[12px] text-ink">Carried forward: {carried[i.key]}</p>}
              <details className="mt-2"><summary className="cursor-pointer text-[12px] font-bold text-brand">Show {i.count === 1 ? "it" : `the ${Math.min(i.count, 200)}`}</summary>
                <ul className="mt-2 space-y-1 text-[12px]">{i.items.map((x, n) => <li key={n}>{x.href ? <Link href={x.href} className="font-bold break-all text-ink hover:text-brand">{x.ref}</Link> : <span className="font-bold">{x.ref}</span>}{x.a !== null && ` · ${pkr(x.a)}`}{x.d && ` · ${day(x.d)}`}{x.note && <span className="text-muted"> · {x.note}</span>}</li>)}</ul></details>
            </li>
          ))}
        </ul>
      </Card>
      <Workflow />
      {(old.length > 0 || events.length > 0) && <Card className="mt-6 p-6">
        <CardHeader title="History" subtitle="Approved figures are never changed or removed" />
        {old.length > 0 && <p className="mt-3 flex flex-wrap gap-3 text-[13px]">{old.map((v) => <Link key={v.version} href={`${path}?version=${v.version}`} aria-current={picked?.version === v.version ? "page" : undefined} className={`font-bold ${picked?.version === v.version ? "text-ink" : "text-brand"}`}>Version {v.version}, {dateTime(v.approved_at)}</Link>)}<Link href={`${path}?version=now`} className={`font-bold ${picked ? "text-brand" : "text-ink"}`}>The books today</Link></p>}
        {old.length > 1 && <Changes a={old[1]} b={old[0]} />}
        <ul className="mt-3 divide-y divide-line text-[13px]">{events.map((e) => <li key={e.id} className="py-2"><span className="font-bold text-ink">{EVENT[e.action]}</span> · {e.user_name} · <span className="text-muted">{dateTime(e.created_at)}</span>{e.reason && <span className="block text-[12px] text-muted">{e.reason}</span>}</li>)}</ul>
      </Card>}
    </>
  );

  function Changes({ a, b }: { a: { version: number; figures: Figures }; b: { version: number; figures: Figures } }) {
    const list = changed(a.figures, b.figures);
    return <p className="mt-2 text-[12px] text-muted">{list.length ? `From version ${a.version} to ${b.version}: ${list.map((d) => `${d.label} ${pkr(d.before)} became ${pkr(d.after)}`).join("; ")}.` : `Versions ${a.version} and ${b.version} have the same figures.`}</p>;
  }

  function Workflow() {
    if (picked && status !== "closed") return null;
    if (status === "closed") return user.role !== "school_admin" || months.some((m) => m.month > month && m.status !== "draft") ? null : (
      <Card className="mt-6 p-6"><CardHeader title="Reopen this month" subtitle="Only when a correction really belongs in this month. Usually a correction dated today is enough: the month stays as approved and the change shows in the current month." />
        <form action={reopenFeeMonth.bind(null, month)} className="mt-4 flex max-w-[640px] flex-wrap items-end gap-3"><div className="min-w-[260px] flex-1"><Label htmlFor="reopen">Reason</Label><Input id="reopen" name="reason" minLength={5} maxLength={500} required /></div><ConfirmButton variant="secondary" title={`Reopen ${monthLabel(month)}?`} body="The accounts office can then add entries dated in this month. The approved version is kept. The month has to be reviewed and approved again." confirmLabel="Reopen the month">Reopen</ConfirmButton></form></Card>
    );
    if (status === "ready") return (
      <Card className="mt-6 p-6"><CardHeader title="Review" subtitle={approver ? "Approving keeps these figures and stops new entries dated in this month." : row!.prepared_by === user.id ? "Someone else has to approve what you prepared. You can still take it back." : "The administrator approves the month."} />
        {row!.note && <p className="mt-3 text-[13px] text-ink">Note from {row!.preparer}: {row!.note}</p>}
        <div className="mt-4 flex flex-wrap items-end gap-6">
          {approver && <form action={approveFeeMonth.bind(null, month)}><ConfirmButton variant="primary" size="md" disabled={stale} title={`Approve and close ${monthLabel(month)}?`} body={`Owed at the end: ${pkr(live.figures.closing.amount)}. Collected: ${pkr(-live.figures.collections.amount)}. After this, nothing can be dated in this month.`} confirmLabel="Approve and close">Approve and close</ConfirmButton></form>}
          {(user.role === "school_admin" || row!.prepared_by === user.id) && <form action={returnFeeMonth.bind(null, month)} className="flex flex-wrap items-end gap-3">{row!.prepared_by !== user.id && <div><Label htmlFor="return">What has to change</Label><Input id="return" name="reason" minLength={5} maxLength={500} required className="w-[280px]" /></div>}<SubmitButton variant="secondary" pendingText="Working…">{row!.prepared_by === user.id ? "Take it back" : "Return to the accountant"}</SubmitButton></form>}
        </div></Card>
    );
    return (
      <Card className="mt-6 p-6"><CardHeader title="Send for review" subtitle="The administrator then approves or returns it" />
        {early ? <div className="mt-4"><Notice tone="blue">{early}</Notice></div> : !prepare ? <div className="mt-4"><Notice tone="blue">You need the fee collection permission to prepare a month.</Notice></div> : stuck.length > 0 ? <div className="mt-4"><Notice tone="coral">Settle first: {stuck.map((i) => ISSUES[i.key][1].toLowerCase()).join("; ")}.</Notice></div> : (
          <form action={submitFeeMonth.bind(null, month)} className="mt-4 max-w-[720px] space-y-4">
            {later.map((i) => <div key={i.key}><Label htmlFor={`reason-${i.key}`}>Why carry forward: {ISSUES[i.key][1].toLowerCase()} ({i.count})</Label><Input id={`reason-${i.key}`} name={`reason-${i.key}`} defaultValue={carried[i.key]} minLength={5} maxLength={500} required /></div>)}
            <div><Label htmlFor="note">Note for the administrator</Label><Input id="note" name="note" maxLength={1000} defaultValue={row?.note} /></div>
            <SubmitButton pendingText="Checking the figures…">Send for review</SubmitButton>
          </form>
        )}</Card>
    );
  }

  async function Entries({ k }: { k: LineKey }) {
    const all = (picked ? (await versionDetail(user.schoolId, row!.id, picked.version))!.detail : live.detail).filter((r) => r.k === k), page = pageParam(sp), rows = all.slice((page - 1) * SIZE, page * SIZE);
    const names = new Map((await sql<{ id: number; name: string; no: string }[]>`select id, full_name as name, admission_no as no from students where school_id = ${user.schoolId} and id = any(${rows.map((r) => r.s ?? 0)}::int[])`).map((s) => [s.id, s]));
    const link = (r: (typeof rows)[number]) => r.ref.startsWith("RCPT-") ? `/receipts/${r.ref}` : k in SETTLEMENT ? `/accountant/reconciliation/trace?q=${encodeURIComponent(r.ref)}` : r.inv ? `/invoices/${r.inv}` : "";
    return (
      <Card className="mt-6 p-6" id="entries">
        <CardHeader title={LINES[k][0]} subtitle={`${all.length} entr${all.length === 1 ? "y" : "ies"}, ${pkr(f[k].amount)}. Dates: ${LINES[k][1].toLowerCase()}`} />
        <div className="mt-3"><DataTable caption={LINES[k][0]} rows={rows} rowKey={(r) => `${r.ref}-${r.d}-${r.a}-${rows.indexOf(r)}`} empty="No entries." columns={[
          { key: "d", header: k === "opening" || k === "closing" ? "Due" : "Day", cell: (r) => day(r.d) },
          { key: "r", header: "Reference", cell: (r) => <>{link(r) ? <Link href={link(r)} className="font-bold break-all text-ink hover:text-brand">{r.ref}</Link> : <span className="font-bold">{r.ref}</span>}{r.inv && r.inv !== r.ref && <Link href={`/invoices/${r.inv}`} className="block text-[11px] text-muted hover:text-brand">{r.inv}</Link>}</> },
          { key: "s", header: "Student", cell: (r) => { const s = names.get(r.s ?? 0); return s ? <>{s.name}<span className="block text-[11px] text-muted">{s.no}</span></> : <span className="text-muted">—</span>; } },
          { key: "n", header: "Details", cell: (r) => <span className="break-words">{[r.m, r.note].filter(Boolean).join(" · ") || "—"}</span> },
          { key: "a", header: "Amount", align: "right", cell: (r) => <span className="font-bold">{pkr(r.a)}</span> },
        ]} /></div>
        <Pager page={page} pageSize={SIZE} total={all.length} params={{ line: k, version: typeof sp.version === "string" ? sp.version : undefined }} path={path} />
      </Card>
    );
  }
}
