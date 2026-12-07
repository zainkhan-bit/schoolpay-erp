import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import { Tabs } from "@/components/ui/tabs";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ago } from "@/lib/format";
import { markAllRead, openNotification } from "../actions";

export const metadata: Metadata = { title: "Notifications · School Pay" };

export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  const user = await requireUser();
  const sp = await searchParams;
  const unreadOnly = sp.show === "unread";
  const rows = await sql<{ id: number; title: string; body: string; link: string; read_at: string | null; created_at: string }[]>`
    select id, title, body, link, read_at::text, created_at::text from notifications
    where user_id = ${user.id} ${unreadOnly ? sql`and read_at is null` : sql``} order by created_at desc limit 100`;
  const [c] = await sql<{ unread: number; total: number }[]>`select count(*) filter (where read_at is null)::int as unread, count(*)::int as total from notifications where user_id = ${user.id}`;
  return (
    <>
      <PageHeader title="Notifications" subtitle={c.unread ? `${c.unread} unread` : "You're all caught up"} actions={<div className="flex gap-2">{c.unread ? <form action={markAllRead}><Button size="sm" variant="secondary">Mark all as read</Button></form> : null}<ButtonLink href="/account/notifications" size="sm" variant="secondary">Alert settings</ButtonLink></div>} />
      <div className="mb-4"><Tabs current={unreadOnly ? "unread" : "all"} items={[{ label: "All", href: "/notifications", value: "all", count: c.total }, { label: "Unread", href: "/notifications?show=unread", value: "unread", count: c.unread }]} /></div>
      <Card className="p-2">
        {rows.length === 0 ? <EmptyState title={unreadOnly ? "No unread notifications" : "No notifications yet"} body="Reminders, approvals and messages will appear here." /> : (
          <ul className="divide-y divide-line">
            {rows.map((n) => (
              <li key={n.id}>
                <form action={openNotification.bind(null, n.id)}>
                  <button className="flex w-full items-start gap-3 rounded-12 p-4 text-left hover:bg-canvas">
                    <span className={`mt-[6px] size-2 shrink-0 rounded-full ${n.read_at ? "bg-line" : "bg-coral"}`} aria-label={n.read_at ? "Read" : "Unread"} />
                    <span className="min-w-0 flex-1"><span className={`block text-[13px] text-ink ${n.read_at ? "" : "font-bold"}`}>{n.title}</span><span className="block text-[12px] text-muted">{n.body}</span></span>
                    <span className="shrink-0 text-[11px] text-muted">{ago(n.created_at)}</span>
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
