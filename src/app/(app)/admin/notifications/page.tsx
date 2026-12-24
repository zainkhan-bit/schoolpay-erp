import type { Metadata } from "next";
import { BuilderLayout } from "@/components/features/builder";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { dateTime, num } from "@/lib/format";
import { AUDIENCES, CHANNELS, deliverDueJobs, fill, ofOneClass, reach, recipients, topicOf, type Audience, SENDABLE } from "@/lib/notify";
import { saveSchoolChannels, sendQueuedNow } from "@/lib/actions/alerts";
import { CATEGORIES, channelStatus, type Category } from "@/lib/delivery";
import { getSetting } from "@/lib/settings";
import { cancelJob, saveTemplate, scheduleNotification, sendTest } from "./actions";

export const metadata: Metadata = { title: "Notifications · School Pay" };
type T = { id: number; key: string; name: string; channel: keyof typeof CHANNELS; subject: string; body: string; enabled: boolean };
const ERR: Record<string, string> = {
  section_id: "Choose a class for this audience.", again: "This message was already sent or scheduled a moment ago, so it was not repeated.", empty: "No one with a School Pay account matches this audience right now.", disabled: "This template is turned off. Enable it first.",
  at: "Choose a future date and time.", template: "Choose a template.", body: "Template name and message (10–1000 characters) are required.", sms_length: "SMS templates must be 320 characters or fewer.",
};

/** A mail server's own words can repeat the address or number it refused. */
const withoutAddresses = (error: string) => error.replace(/\S+@\S+/g, "the address").replace(/\+?\d[\d -]{7,}\d/g, "the number");
const STATE: [string, string][] = [["sent", "sent"], ["demo", "demo"], ["queued", "waiting"], ["sending", "being sent"], ["failed", "failed"], ["skipped", "skipped"]];
const totalsOf = (states: Record<string, number> | null) => STATE.filter(([k]) => states?.[k]).map(([k, label]) => `${num(states![k])} ${label}`).join(" · ");

export default async function NotificationsPage({ searchParams }: PageProps<"/admin/notifications">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  await deliverDueJobs(user.schoolId);
  const [templates, jobs, sections] = await Promise.all([
    sql<T[]>`select id, key, name, channel, subject, body, enabled from notification_templates where school_id = ${user.schoolId} order by id`,
    sql<{ id: number; title: string; channel: string; audience: string; class_label: string | null; scheduled_for: string; status: string; recipients: number; delivered: number; states: Record<string, number> | null }[]>`
    select j.id, j.title, j.channel, j.audience, (select c.name || ' ' || se.name from sections se join classes c on c.id = se.class_id where se.id = j.section_id) as class_label,
      j.scheduled_for::text, j.status, j.recipients, j.delivered,
      (select jsonb_object_agg(status, n) from (select d.status, count(distinct d.user_id)::int as n from notification_deliveries d where d.job_id = j.id group by d.status) x) as states
    from notification_jobs j where j.school_id = ${user.schoolId} order by j.scheduled_for desc limit 12`,
    sql<{ id: number; label: string }[]>`select se.id, c.name || ' ' || se.name as label from sections se join classes c on c.id = se.class_id where c.school_id = ${user.schoolId} order by c.grade_level, se.name`,
  ]);
  const [channels, deliveries, totals] = await Promise.all([
    getSetting(user.schoolId, "notifications"),
    // One line per message with its totals. Who got it at which address is nobody's business but theirs.
    sql<{ id: number; channel: string; category: string; title: string; created_at: string; error: string | null; states: Record<string, number> }[]>`
      select max(id) as id, channel, category, title, max(created_at)::text as created_at, max(error) as error, jsonb_object_agg(status, n) as states from (
        select max(id) as id, channel, category, case when category = 'messages' then 'New message' else title end as title, date_trunc('minute', created_at) as at, max(created_at) as created_at,
          max(nullif(error, '')) as error, status, count(*)::int as n
        from notification_deliveries where school_id = ${user.schoolId} and created_at > now() - interval '30 days' group by 2, 3, 4, 5, status) x
      group by channel, category, title, at order by 1 desc limit 15`,
    sql<{ channel: string; status: string; n: number }[]>`
      select channel, status, count(*)::int as n from notification_deliveries where school_id = ${user.schoolId} and created_at > now() - interval '7 days' group by 1, 2`,
  ]);
  const live = channelStatus();
  const count = (channel: string, status?: string) => totals.filter((t) => t.channel === channel && (!status || t.status === status)).reduce((a, t) => a + t.n, 0);
  const tpl = templates.find((t) => t.id === Number(sp.template)) ?? templates[0];
  const channel = SENDABLE.find((c) => c === sp.channel) ?? SENDABLE.find((c) => c === tpl?.channel) ?? "push";
  const audience = (typeof sp.audience === "string" && sp.audience in AUDIENCES ? sp.audience : "outstanding") as Audience;
  const section = sections.find((x) => x.id === Number(sp.section_id))?.id ?? null;
  const list = await recipients(user.schoolId, audience, section);
  const accounts = await reach(user.schoolId, list, "push", topicOf(audience)), reachable = await reach(user.schoolId, list, channel, topicOf(audience));
  const preview = tpl && list[0] ? fill(tpl.body, list[0].vars) : tpl?.body ?? "";
  const editing = templates.find((t) => t.id === Number(sp.edit));
  return (
    <>
      <PageHeader title="Notifications" subtitle="Schedule app, WhatsApp and email messages from templates" />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Check the form."}</Notice></div>}
      {sp.tested && <div className="mb-4"><Notice>Test sent to your notifications.</Notice></div>}
      {sp.sent && <div className="mb-4"><Notice>Message processed. Check the delivery log for channel outcomes.</Notice></div>}
      {sp.scheduled && <div className="mb-4"><Notice>Message scheduled.</Notice></div>}
      {sp.cancelled && <div className="mb-4"><Notice>Scheduled message cancelled.</Notice></div>}
      {sp.template_saved && <div className="mb-4"><Notice>Template saved.</Notice></div>}
      {sp.channels && <div className="mb-4"><Notice>Alert channels saved.</Notice></div>}
      {typeof sp.flushed === "string" && <div className="mb-4"><Notice>{Number(sp.flushed) ? `${num(Number(sp.flushed))} queued alerts processed.` : "Nothing was waiting in the queue."}</Notice></div>}

      <form>
        <BuilderLayout
          summary={[["People", num(list.length)], ["Get it in the app", num(accounts)], ...(channel === "push" ? [] : [[`Also by ${CHANNELS[channel]}`, num(reachable)] as [string, string]]), ["Characters", preview.length]]}
          steps={[{ label: "Preview message", done: Boolean(preview) }, { label: "Choose audience", done: list.length > 0 }, { label: "Test delivery", done: Boolean(sp.tested) }, { label: "Delivery history", done: jobs.length > 0 }]}
          actions={<><Button formAction={sendTest} variant="secondary">Send test to me</Button><Button formAction={scheduleNotification}>Schedule notification</Button></>}
          preview={
            <Card className="p-6">
              <CardHeader title="Preview" subtitle={list[0] ? `As ${list[0].name} will receive it` : "No recipients in this audience"} />
              <p className="mt-4 whitespace-pre-wrap rounded-12 bg-canvas p-4 text-[13px] text-ink" data-testid="notif-preview">{preview}</p>
              <p className="mt-4 text-[12px] text-muted" data-testid="notif-reach">
                Everyone with a School Pay account gets this in the app.{list.length > accounts && ` ${num(list.length - accounts)} without an active account will not get it.`}
                {channel !== "push" && ` ${num(reachable)} also turned on ${CHANNELS[channel]} for this topic${channel === "email" ? " with a verified address" : ""}. The others get it in the app only.`}
                {channel === "email" && " The email only says that there is a message, and links to it."}
              </p>
            </Card>
          }
        >
          <Card className="p-6">
            <CardHeader title="Compose" subtitle="Change template, channel or audience and press Update preview" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField label="Channel" name="channel"><Select id="channel" name="channel" defaultValue={channel}>{SENDABLE.map((k) => <option key={k} value={k}>{CHANNELS[k]}</option>)}</Select></FormField>
              <FormField label="Template" name="template"><Select id="template" name="template" defaultValue={tpl?.id}>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.enabled ? "" : " (off)"}</option>)}</Select></FormField>
              <FormField label="Audience" name="audience"><Select id="audience" name="audience" defaultValue={audience}>{Object.entries(AUDIENCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
              <FormField label="Schedule" name="schedule"><Select id="schedule" name="schedule" defaultValue="tomorrow"><option value="now">Send now</option><option value="tomorrow">Tomorrow 09:00</option><option value="custom">Pick date and time</option></Select></FormField>
              <FormField label="Date and time (if picked)" name="at"><Input id="at" name="at" type="datetime-local" /></FormField>
              <FormField label="Class (for “One class”)" name="section_id"><Select id="section_id" name="section_id" defaultValue={section ?? ""}><option value="">Choose class</option>{sections.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select></FormField>
              <div className="flex items-end"><Button formMethod="get" formAction="/admin/notifications" variant="secondary">Update preview</Button></div>
            </div>
          </Card>
        </BuilderLayout>
      </form>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card className="p-6">
          <CardHeader title="Delivery history" subtitle="Most recent first" />
          <ul className="mt-4 divide-y divide-line">
            {jobs.map((j) => (
              <li key={j.id} className="flex items-center justify-between gap-3 py-3 text-[12px]">
                <div><p className="font-bold text-ink">{j.title}</p><p className="text-muted">{CHANNELS[j.channel as keyof typeof CHANNELS]} · {ofOneClass(j.audience) && j.class_label ? `${AUDIENCES[j.audience as Audience].replace("One class", j.class_label)}` : AUDIENCES[j.audience as Audience] ?? j.audience} · {dateTime(j.scheduled_for)}</p>{j.status === "sent" && <p className="text-muted">{num(j.delivered)} of {num(j.recipients)} in the app{j.channel === "email" || j.channel === "whatsapp" ? ` · ${CHANNELS[j.channel]}: ${totalsOf(j.states) || "nobody turned it on"}` : ""}</p>}</div>
                <div className="flex items-center gap-2">
                  <Badge tone={j.status === "sent" ? "mint" : j.status === "scheduled" ? "blue" : "gray"}>{j.status}</Badge>
                  {j.status === "scheduled" && <form action={cancelJob.bind(null, j.id)}><Button size="sm" variant="secondary">Cancel</Button></form>}
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-6">
          <CardHeader title="Templates" subtitle="Use {{student_name}}, {{guardian_name}}, {{amount}}, {{due_date}}, {{school_name}}" />
          <ul className="mt-4 divide-y divide-line">
            {templates.map((t) => (
              <li key={t.id} className="py-3 text-[12px]">
                <div className="flex items-center justify-between gap-3">
                  <div><p className="font-bold text-ink">{t.name}</p><p className="text-muted">{t.channel === "sms" ? "App, WhatsApp or email" : CHANNELS[t.channel]} · {t.body.length} characters</p></div>
                  <div className="flex items-center gap-2"><Badge tone={t.enabled ? "mint" : "gray"}>{t.enabled ? "On" : "Off"}</Badge><ButtonLink href={`/admin/notifications?edit=${t.id}#tpl`} size="sm" variant="secondary">Edit</ButtonLink></div>
                </div>
                {editing?.id === t.id && (
                  <form action={saveTemplate.bind(null, t.id)} id="tpl" className="mt-3 space-y-3 rounded-12 bg-canvas p-4">
                    <FormField label="Name" name="name"><Input id="name" name="name" defaultValue={t.name} /></FormField>
                    {t.channel === "email" && <FormField label="Subject" name="subject"><Input id="subject" name="subject" defaultValue={t.subject} /></FormField>}
                    <FormField label="Message" name="body"><Textarea id="body" name="body" rows={4} defaultValue={t.body.replace(/\\n/g, "\n")} /></FormField>
                    <label className="flex items-center gap-2 text-[12px]"><input type="checkbox" name="enabled" defaultChecked={t.enabled} /> Enabled</label>
                    <div className="flex gap-2"><Button size="sm">Save template</Button><ButtonLink href="/admin/notifications" size="sm" variant="secondary">Close</ButtonLink></div>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Card className="mt-6 p-6" id="alerts">
        <CardHeader title="Email and WhatsApp alerts" subtitle="Every app notification about fees, attendance, results, events, leave, announcements and admissions also goes to a person’s verified email or WhatsApp, when they turned that on in Alert settings" />
        <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_2fr]">
          <form action={saveSchoolChannels} className="space-y-3 rounded-12 bg-canvas p-4">
            {(["email", "whatsapp"] as const).map((c) => (
              <label key={c} className="flex items-start gap-3 text-[13px]">
                <input type="checkbox" name={c} defaultChecked={channels[c]} className="mt-[3px]" />
                <span><span className="flex items-center gap-2 font-bold text-ink">{c === "email" ? "Email" : "WhatsApp"} <Badge tone={live[c] ? "mint" : "blue"}>{live[c] ? "Live" : "Demo mode"}</Badge></span>
                  <span className="block text-[12px] text-muted">Last 7 days: {num(count(c, "sent"))} sent · {num(count(c, "demo"))} demo · {num(count(c, "failed"))} failed · {num(count(c, "queued"))} waiting</span></span>
              </label>
            ))}
            <p className="text-[11px] text-muted">{live.whatsapp ? "WhatsApp goes only to people who opted in." : "Add the WhatsApp Business keys on the server to send for real. Until then alerts are logged as demo."} {live.email ? "" : "Email needs SMTP settings on the server."}</p>
            <div className="flex flex-wrap gap-2"><Button size="sm">Save channels</Button><Button size="sm" variant="secondary" formAction={sendQueuedNow}>Send queued now</Button></div>
          </form>
          <ul className="divide-y divide-line" data-testid="delivery-log">
            {deliveries.length === 0 && <li className="py-3 text-[12px] text-muted">No email or WhatsApp alerts yet.</li>}
            {deliveries.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 py-2 text-[12px]">
                <div className="min-w-0"><p className="truncate font-bold text-ink">{d.title}</p><p className="truncate text-muted">{d.channel === "whatsapp" ? "WhatsApp" : "Email"} · {CATEGORIES[d.category as Category] ?? "General"} · {dateTime(d.created_at)}{d.error ? ` · ${withoutAddresses(d.error)}` : ""}</p></div>
                <Badge tone={d.states.failed ? "coral" : d.states.queued || d.states.sending ? "amber" : d.states.demo ? "blue" : d.states.sent ? "mint" : "gray"}>{totalsOf(d.states)}</Badge>
              </li>
            ))}
          </ul>
        </div>
      </Card>
    </>
  );
}
