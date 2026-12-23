import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FieldGrid } from "@/components/ui/field";
import { FormField, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { rateTicket, replyTicket, setTicketStatus } from "@/lib/actions/support";
import { TICKET_CATEGORIES } from "@/lib/support-categories";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { UploadLink } from "@/components/features/upload-link";
import { FileInput } from "@/components/ui/file-input";
import { MAX_DOCUMENT, type UploadStatus } from "@/lib/upload-rules";
import { dateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Support ticket · School Pay" };

export default async function TicketPage({ params, searchParams }: PageProps<"/support/[id]">) {
  const user = await requireUser();
  const id = Number((await params).id) || 0;
  const sp = await searchParams;
  const [t] = await sql<{ id: number; subject: string; body: string; category: keyof typeof TICKET_CATEGORIES; priority: string; status: string; created_at: string; school: string; author: string | null; user_id: number; rating: number | null; feedback: string }[]>`
    select t.id, t.subject, t.body, t.category, t.priority, t.status, t.created_at::text, s.name as school, u.name as author, t.user_id, t.rating, t.feedback
    from support_tickets t join schools s on s.id = t.school_id left join users u on u.id = t.user_id
    where t.id = ${id} and (${user.role === "super_admin"} or t.user_id = ${user.id} or (${user.role === "school_admin"} and t.school_id = ${user.schoolId ?? 0}))`;
  if (!t) notFound();
  const replies = await sql<{ id: number; body: string; attachment_name: string; created_at: string; name: string | null; staff: boolean }[]>`
    select r.id, r.body, r.attachment_name, r.created_at::text, coalesce(u.name, 'School Pay support') as name, coalesce(u.role = 'super_admin', true) as staff from support_replies r left join users u on u.id = r.user_id where r.ticket_id = ${t.id} order by r.created_at`;
  const files = await sql<{ id: number; reply_id: number | null; name: string; status: UploadStatus | null; removed: boolean }[]>`select a.id, a.reply_id, a.name, u.status, u.removed_at is not null as removed from support_attachments a left join uploads u on u.id = a.upload_id where a.ticket_id = ${t.id}`;
  const download = (replyId: number | null) => files.filter((file) => file.reply_id === replyId).map((file) =>
    <p key={file.id} className="mt-2 text-xs"><UploadLink href={`/support/${t.id}/files/${file.id}`} name={file.name} status={file.status} removed={file.removed} /></p>);
  const ref = `SUP-${String(t.id).padStart(4, "0")}`;
  const closed = t.status === "resolved" || t.status === "closed";
  const mine = t.user_id === user.id;
  return (
    <>
      <PageHeader title="Support ticket details" subtitle={`${ref} · ${t.subject}`} actions={<ButtonLink href="/support" size="sm" variant="secondary">All tickets</ButtonLink>} />
      {sp.created && <div className="mb-4"><Notice>Ticket {ref} created. We usually reply within one working day.</Notice></div>}
      {sp.replied && <div className="mb-4"><Notice>Reply sent.</Notice></div>}
      {sp.thanks && <div className="mb-4"><Notice>Thank you for the feedback.</Notice></div>}
      {sp.error === "attachment" && <Notice tone="coral">Choose a PDF, PNG, or JPEG under 2 MB.</Notice>}
      {sp.error === "storage" && <div className="mb-4"><Notice tone="coral">Your plan’s storage is full. Reply without a file, or remove old uploads under Upload safety.</Notice></div>}
      {sp.error === "body" && <div className="mb-4"><Notice tone="coral">Write a reply first.</Notice></div>}
      {sp.error === "closed" && <div className="mb-4"><Notice tone="coral">Closed tickets can’t be reopened. Create a new ticket instead.</Notice></div>}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <Card className="p-6">
            <div className="flex items-start gap-3"><Avatar name={t.author ?? "User"} size={36} /><div><p className="text-[13px] font-bold text-ink">{t.author ?? "Deleted user"} <span className="font-normal text-muted">· {dateTime(t.created_at)}</span></p><p className="mt-2 text-[13px] whitespace-pre-line text-ink">{t.body}</p>{download(null)}</div></div>
          </Card>
          {replies.map((r) => (
            <Card key={r.id} className={`p-6 ${r.staff ? "border-brand/40 bg-mint/30" : ""}`}>
              <div className="flex items-start gap-3"><Avatar name={r.name ?? "User"} size={36} /><div><p className="text-[13px] font-bold text-ink">{r.name ?? "Deleted user"} {r.staff && <Badge>School Pay support</Badge>} <span className="font-normal text-muted">· {dateTime(r.created_at)}</span></p><p className="mt-2 text-[13px] whitespace-pre-line text-ink">{r.body}</p>{download(r.id)}{r.attachment_name && !files.some((file) => file.reply_id === r.id) && <p className="mt-2 text-[11px] text-muted">{r.attachment_name} · filename only</p>}</div></div>
            </Card>
          ))}
          {!closed || user.role === "super_admin" ? (
            <Card className="p-6" id="reply">
              <CardHeader title="Reply" subtitle="Avoid passwords and sensitive student data" />
              <form action={replyTicket.bind(null, t.id)} className="mt-4 space-y-4">
                <FormField label="Reply" name="body"><Textarea id="body" name="body" rows={4} required placeholder="Enter reply" /></FormField>
                <FormField label="Attachment" name="attachment" hint="(optional file)"><FileInput id="attachment" name="attachment" maxEach={MAX_DOCUMENT} accept="application/pdf,image/jpeg,image/png" className="py-2" /></FormField>
                <SubmitButton>Send reply</SubmitButton>
              </form>
            </Card>
          ) : null}
          {closed && mine && (
            <Card className="p-6" id="feedback">
              <CardHeader title="How was your experience?" subtitle="Share feedback about the support you received. Don’t include passwords or private records." />
              {t.rating ? <p className="mt-3 text-[13px] text-ink">You rated this {"★".repeat(t.rating)}{"☆".repeat(5 - t.rating)}{t.feedback ? `: “${t.feedback}”` : "."}</p> : (
                <form action={rateTicket.bind(null, t.id)} className="mt-4 grid gap-4 sm:grid-cols-2">
                  <FormField label="Rating" name="rating"><Select id="rating" name="rating" defaultValue="5" required>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{"★".repeat(n)} {n}</option>)}</Select></FormField>
                  <FormField label="Comments" name="feedback" hint="(optional)" className="sm:col-span-2"><Textarea id="feedback" name="feedback" rows={3} /></FormField>
                  <div className="flex gap-3 sm:col-span-2"><SubmitButton>Submit feedback</SubmitButton><ButtonLink href="/support" variant="ghost">Skip</ButtonLink></div>
                </form>
              )}
            </Card>
          )}
        </div>
        <Card className="h-fit p-5">
          <CardHeader title="Ticket" />
          <div className="mt-4"><FieldGrid>
            <Field label="Reference" value={ref} />
            <Field label="Status" value={<StatusBadge status={t.status === "pending" ? "in_progress" : t.status === "closed" ? "inactive" : t.status} label={t.status === "pending" ? "Awaiting you" : t.status} />} />
            <Field label="Category" value={TICKET_CATEGORIES[t.category] ?? t.category} />
            <Field label="Priority" value={t.priority} />
            {user.role === "super_admin" && <Field label="School" value={t.school} />}
          </FieldGrid></div>
          <div className="mt-4 flex flex-wrap gap-2">
            {!closed && <form action={setTicketStatus.bind(null, t.id, "resolved")}><Button size="sm">Mark resolved</Button></form>}
            {!closed && <form action={setTicketStatus.bind(null, t.id, "closed")}><Button size="sm" variant="secondary">Close ticket</Button></form>}
            {t.status === "resolved" && <form action={setTicketStatus.bind(null, t.id, "open")}><Button size="sm" variant="secondary">Reopen</Button></form>}
            {t.status === "closed" && user.role === "super_admin" && <form action={setTicketStatus.bind(null, t.id, "open")}><Button size="sm" variant="secondary">Reopen</Button></form>}
          </div>
        </Card>
      </div>
    </>
  );
}
