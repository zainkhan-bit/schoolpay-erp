import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago, dateTime } from "@/lib/format";
import { canMessage, contactsFor } from "@/lib/messaging";
import { sendMessage } from "../actions";

export const metadata: Metadata = { title: "Messages · School Pay" };

export default async function InboxPage({ searchParams }: PageProps<"/inbox">) {
  const user = await requireUser();
  const sp = await searchParams;
  const threads = await sql<{ other: number; name: string; role: string; last: string; body: string; unread: number }[]>`
    with m as (
      select case when sender_id = ${user.id} then recipient_id else sender_id end as other, body, created_at, (recipient_id = ${user.id} and read_at is null) as unread
      from messages where sender_id = ${user.id} or recipient_id = ${user.id})
    select m.other, u.name, u.role::text, max(m.created_at)::text as last, (array_agg(m.body order by m.created_at desc))[1] as body, count(*) filter (where m.unread)::int as unread
    from m join users u on u.id = m.other group by m.other, u.name, u.role order by max(m.created_at) desc`;
  const withId = Number(sp.with) || 0;
  const other = withId && (await canMessage(user, withId)) ? (await sql<{ id: number; name: string; role: string }[]>`select id, name, role::text from users where id = ${withId}`)[0] : undefined;
  if (other) await sql`update messages set read_at = now() where sender_id = ${other.id} and recipient_id = ${user.id} and read_at is null`;
  const convo = other ? await sql<{ id: number; mine: boolean; subject: string; body: string; created_at: string }[]>`
    select id, sender_id = ${user.id} as mine, subject, body, created_at::text from messages
    where (sender_id = ${user.id} and recipient_id = ${other.id}) or (sender_id = ${other.id} and recipient_id = ${user.id}) order by created_at` : [];
  const contacts = other ? [] : await contactsFor(user);
  const notices = user.schoolId ? await sql<{ id: number; title: string; body: string; published_at: string; pinned: boolean }[]>`
    select id, title, body, published_at::text, pinned from notices where school_id = ${user.schoolId} and status <> 'draft' and published_at <= now()
      and audience in ('all', ${user.role === "parent" ? "parents" : user.role === "student" ? "students" : "staff"}, ${user.role === "teacher" ? "teachers" : "staff"}) order by pinned desc, published_at desc limit 5` : [];
  return (
    <>
      <PageHeader title="Messages" subtitle="Conversations with teachers, families and the school office" />
      {sp.error === "recipient" && <div className="mb-4"><Notice tone="coral">Choose someone you are allowed to message.</Notice></div>}
      {sp.error === "body" && <div className="mb-4"><Notice tone="coral">Write a message (up to 2,000 characters).</Notice></div>}
      {sp.error === "rate" && <div className="mb-4"><Notice tone="coral">You have sent a lot of messages in a short time. Please wait a few minutes.</Notice></div>}
      <div className="grid gap-6 xl:grid-cols-[340px_minmax(0,1fr)]">
        <Card className="p-2">
          <div className="flex items-center justify-between p-3"><p className="text-[14px] font-bold text-ink">Conversations</p><Link href="/inbox?new=1" className="text-[12px] font-bold text-brand">New message</Link></div>
          {threads.length === 0 ? <p className="p-3 text-[12px] text-muted">No conversations yet.</p> : (
            <ul>{threads.map((t) => (
              <li key={t.other}><Link href={`/inbox?with=${t.other}`} className={`flex items-start gap-3 rounded-12 p-3 hover:bg-canvas ${t.other === other?.id ? "bg-canvas" : ""}`}>
                <Avatar name={t.name} size={36} />
                <span className="min-w-0 flex-1"><span className="flex justify-between gap-2"><span className={`truncate text-[13px] text-ink ${t.unread ? "font-bold" : ""}`}>{t.name}</span><span className="shrink-0 text-[10px] text-muted">{ago(t.last)}</span></span><span className="block truncate text-[12px] text-muted">{t.body}</span></span>
                {t.unread > 0 && <Badge tone="coral">{t.unread}</Badge>}
              </Link></li>
            ))}</ul>
          )}
        </Card>
        <div className="space-y-6">
          {other ? (
            <Card className="p-6">
              <CardHeader title={other.name} subtitle={other.role.replace("_", " ")} />
              <ol className="mt-4 space-y-3">
                {convo.map((m) => (
                  <li key={m.id} className={`max-w-[80%] rounded-12 p-3 text-[13px] ${m.mine ? "ml-auto bg-brand text-paper" : "bg-canvas text-ink"}`}>
                    {m.subject && <p className="mb-1 font-bold">{m.subject}</p>}<p className="whitespace-pre-wrap">{m.body}</p><p className={`mt-1 text-[10px] ${m.mine ? "text-mint" : "text-muted"}`}>{dateTime(m.created_at)}</p>
                  </li>
                ))}
              </ol>
              <form action={sendMessage} className="mt-4 space-y-3">
                <input type="hidden" name="to" value={other.id} />
                <FormField label="Reply" name="body"><Textarea id="body" name="body" rows={3} maxLength={2000} required /></FormField>
                <div className="flex justify-end"><Button>Send</Button></div>
              </form>
            </Card>
          ) : (
            <Card className="p-6">
              <CardHeader title="New message" subtitle={contacts.length ? `${contacts.length} people you can write to` : "No contacts available"} />
              {contacts.length > 0 ? (
                <form action={sendMessage} className="mt-4 space-y-3">
                  <FormField label="To" name="to"><Select id="to" name="to" required defaultValue="">{[<option key="" value="" disabled>Choose a recipient</option>, ...contacts.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.detail}</option>)]}</Select></FormField>
                  <FormField label="Subject" name="subject"><Input id="subject" name="subject" maxLength={120} /></FormField>
                  <FormField label="Message" name="body"><Textarea id="body" name="body" rows={4} maxLength={2000} required /></FormField>
                  <div className="flex justify-end"><Button>Send message</Button></div>
                </form>
              ) : <EmptyState title="Nobody to message yet" />}
            </Card>
          )}
          {notices.length > 0 && (
            <Card className="p-6">
              <CardHeader title="School notices" />
              <ul className="mt-3 divide-y divide-line">{notices.map((n) => <li key={n.id} className="py-3 text-[13px]"><p className="font-bold text-ink">{n.pinned && <Badge tone="amber">Pinned</Badge>} {n.title}</p><p className="text-[12px] text-muted">{n.body}</p><p className="text-[10px] text-muted">{ago(n.published_at)}</p></li>)}</ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
