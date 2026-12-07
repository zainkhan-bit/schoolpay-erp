import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Notice, Select, Textarea } from "@/components/ui/form";
import { RecordList, RecordRow } from "@/components/ui/list";
import { StatCard } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { updateContactRequest } from "@/lib/actions/platform";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { preferredTime, REQUEST_STATUS, type RequestStatus } from "@/lib/demo-requests";
import { ago, dateTime, todayISO } from "@/lib/format";

export const metadata: Metadata = { title: "Demo requests · School Pay" };

type Row = { id: number; kind: "contact" | "demo"; name: string; email: string; phone: string; school_name: string; city: string; preferred_date: string | null; preferred_slot: string; message: string; status: RequestStatus; notes: string; handled_by: string | null; handled_at: string | null; created_at: string };

const TABS = [["demo", "Demo bookings"], ["contact", "Messages"], ["all", "All"]] as const;
const STATUSES = Object.keys(REQUEST_STATUS) as RequestStatus[];
const telHref = (p: string) => `tel:${p.replace(/[^\d+]/g, "")}`;

export default async function DemoRequests({ searchParams }: PageProps<"/platform/demo-requests">) {
  await requireUser(["super_admin"]);
  const sp = await searchParams;
  const tab = TABS.some(([k]) => k === sp.tab) ? (sp.tab as (typeof TABS)[number][0]) : "demo";
  const status = STATUSES.includes(sp.status as RequestStatus) ? (sp.status as RequestStatus) : null;
  const [rows, counts, picked] = await Promise.all([
    sql<Row[]>`
      select r.id, r.kind, r.name, r.email, r.phone, r.school_name, r.city, r.preferred_date::text, r.preferred_slot, r.message, r.status, r.notes, u.name as handled_by, r.handled_at::text, r.created_at::text
      from contact_requests r left join users u on u.id = r.handled_by
      where (${tab} = 'all' or r.kind = ${tab}) and (${status}::text is null or r.status = ${status})
      order by (r.status in ('done','closed')), r.created_at desc limit 200`,
    sql<{ new_demo: number; new_msg: number; scheduled: number; today: number }[]>`
      select count(*) filter (where kind = 'demo' and status = 'new')::int as new_demo,
        count(*) filter (where kind = 'contact' and status = 'new')::int as new_msg,
        count(*) filter (where status = 'scheduled')::int as scheduled,
        count(*) filter (where created_at::date = ${todayISO()}::date)::int as today
      from contact_requests`,
    Number(sp.open) > 0
      ? sql<Row[]>`select r.id, r.kind, r.name, r.email, r.phone, r.school_name, r.city, r.preferred_date::text, r.preferred_slot, r.message, r.status, r.notes, u.name as handled_by, r.handled_at::text, r.created_at::text
          from contact_requests r left join users u on u.id = r.handled_by where r.id = ${Number(sp.open)}`
      : Promise.resolve([] as Row[]),
  ]);
  const c = counts[0];
  const sel = picked[0];
  const qs = (p: Record<string, string | number | null>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ tab, status, ...p })) if (v !== null) q.set(k, String(v));
    return `/platform/demo-requests?${q}`;
  };
  return (
    <>
      <PageHeader title="Demo requests" subtitle="Demo bookings and messages from the School Pay website" />
      {sp.saved && <div className="mb-4"><Notice>Request updated.</Notice></div>}
      {sp.error && <div className="mb-4"><Notice tone="coral">Pick a status from the list.</Notice></div>}
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="New demo bookings" value={c.new_demo} note="Waiting for a call back" tone={c.new_demo ? "amber" : "brand"} />
        <StatCard label="Demos scheduled" value={c.scheduled} note="Time confirmed" tone="blue" />
        <StatCard label="New messages" value={c.new_msg} note="From the contact page" />
        <StatCard label="Received today" value={c.today} note="Bookings and messages" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_388px]">
        <Card className="p-6">
          <CardHeader title="Inbox" subtitle="Newest first. Done and closed requests move to the bottom." />
          <nav aria-label="Request type" className="mt-4 flex flex-wrap gap-2">
            {TABS.map(([k, l]) => <Link key={k} href={qs({ tab: k, open: null })} aria-current={tab === k ? "page" : undefined} className={`rounded-full px-3 py-1 text-[12px] font-bold ${tab === k ? "bg-brand text-paper" : "bg-canvas text-ink"}`}>{l}</Link>)}
            <span className="mx-1 w-px bg-line" />
            {[null, ...STATUSES].map((s) => <Link key={s ?? "any"} href={qs({ status: s, open: null })} aria-current={status === s ? "page" : undefined} className={`rounded-full px-3 py-1 text-[12px] font-bold ${status === s ? "bg-ink text-paper" : "bg-canvas text-muted"}`}>{s ? REQUEST_STATUS[s] : "Any status"}</Link>)}
          </nav>
          <div className="mt-4">
            <RecordList empty={tab === "contact" ? "No messages yet." : "No demo bookings yet. They appear here as soon as a school books on the website."}>
              {rows.map((r) => (
                <RecordRow key={r.id}
                  item={r.kind === "demo" ? r.school_name : r.name}
                  detail={`${r.kind === "demo" ? `${r.name} · ${r.city || "—"} · ${preferredTime(r.preferred_date, r.preferred_slot) || "any time"}` : `${r.school_name || r.email}`} · ${ago(r.created_at)}`}
                  status={<StatusBadge status={r.status} label={REQUEST_STATUS[r.status]} />}
                  action={<Link className="font-bold text-brand" href={qs({ open: r.id })}>Open →</Link>} />
              ))}
            </RecordList>
          </div>
        </Card>
        <div className="space-y-6">
          {sel ? (
            <Card className="p-6">
              <CardHeader title={sel.kind === "demo" ? sel.school_name : sel.name} subtitle={sel.kind === "demo" ? `Demo booking · ${dateTime(sel.created_at)}` : `Website message · ${dateTime(sel.created_at)}`} action={<Badge tone={sel.kind === "demo" ? "blue" : "gray"}>{sel.kind === "demo" ? "Demo" : "Message"}</Badge>} />
              <dl className="mt-4 space-y-1 text-[12px]">
                {([["Name", sel.name], ["School", sel.school_name || "—"], ...(sel.kind === "demo" ? [["City", sel.city || "—"], ["Preferred time", preferredTime(sel.preferred_date, sel.preferred_slot) || "Any time"]] : [])] as [string, string][]).map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className="text-right font-bold text-ink">{v}</dd></div>)}
                <div className="flex justify-between gap-3"><dt className="text-muted">Email</dt><dd><a className="font-bold text-brand" href={`mailto:${sel.email}?subject=${encodeURIComponent(sel.kind === "demo" ? "Your School Pay demo" : "Re: your message to School Pay")}`}>{sel.email}</a></dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted">Phone</dt><dd>{sel.phone ? <a className="font-bold text-brand" href={telHref(sel.phone)}>{sel.phone}</a> : "—"}</dd></div>
              </dl>
              {sel.message && <p className="mt-3 rounded-12 bg-canvas p-3 text-[12px] whitespace-pre-wrap text-ink">{sel.message}</p>}
              <form action={updateContactRequest.bind(null, sel.id)} className="mt-4 grid gap-3">
                <FormField label="Status" name="status">
                  <Select id="status" name="status" defaultValue={sel.status}>{STATUSES.map((s) => <option key={s} value={s}>{REQUEST_STATUS[s]}</option>)}</Select>
                </FormField>
                <FormField label="Team notes" name="notes" hint="(only the School Pay team sees these)">
                  <Textarea id="notes" name="notes" rows={3} maxLength={1000} defaultValue={sel.notes} placeholder="e.g. Called, demo fixed for Tuesday 11 am on Google Meet" />
                </FormField>
                <SubmitButton size="sm">Save</SubmitButton>
                {sel.handled_at && <p className="text-[11px] text-muted">Last updated by {sel.handled_by ?? "—"} {ago(sel.handled_at)}.</p>}
              </form>
            </Card>
          ) : (
            <Card className="p-6">
              <CardHeader title="How to handle a booking" subtitle="Pick a request to open it" />
              <ol className="mt-3 space-y-2 text-[12px] text-muted"><li>1. Call or email the school within one working day</li><li>2. Fix the time and mark it Scheduled</li><li>3. Give the demo, then mark it Done</li><li>4. If they want to start, create the school under Schools</li></ol>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
