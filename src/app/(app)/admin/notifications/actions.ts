"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { AUDIENCES, CHANNELS, deliverDueJobs, fill, recipients, type Audience } from "@/lib/notify";

const schema = z.object({
  template: z.coerce.number().int().positive(),
  channel: z.enum(Object.keys(CHANNELS) as [keyof typeof CHANNELS]),
  audience: z.enum(Object.keys(AUDIENCES) as [Audience]),
  schedule: z.enum(["now", "tomorrow", "custom"]),
  at: z.string().optional(),
});

async function load(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = schema.safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/admin/notifications?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const [t] = await sql<{ id: number; name: string; subject: string; body: string; enabled: boolean }[]>`select id, name, subject, body, enabled from notification_templates where id = ${d.data.template} and school_id = ${user.schoolId}`;
  if (!t) redirect("/admin/notifications?error=template");
  return { user, d: d.data, t };
}

export async function sendTest(form: FormData) {
  const { user, d, t } = await load(form);
  const [sample] = await recipients(user.schoolId, d.audience);
  const body = fill(t.body, sample?.vars ?? {});
  await sql`insert into notifications (user_id, title, body, link) values (${user.id}, ${`Test: ${t.name}`}, ${body}, '/admin/notifications')`;
  await sql`insert into notification_jobs (school_id, template_id, channel, audience, title, body, scheduled_for, status, recipients, delivered, created_by, sent_at)
    values (${user.schoolId}, ${t.id}, ${d.channel}, ${d.audience}, ${`Test: ${t.name}`}, ${t.body}, now(), 'test', 1, 1, ${user.id}, now())`;
  await audit(user, "notification.test_sent", "notification_template", t.id);
  redirect(`/admin/notifications?tested=1&template=${t.id}&channel=${d.channel}&audience=${d.audience}`);
}

export async function scheduleNotification(form: FormData) {
  const { user, d, t } = await load(form);
  if (!t.enabled) redirect(`/admin/notifications?error=disabled&template=${t.id}`);
  if (form.get("consent") !== "on") redirect(`/admin/notifications?error=consent&template=${t.id}&channel=${d.channel}&audience=${d.audience}`);
  const list = await recipients(user.schoolId, d.audience);
  if (!list.length) redirect(`/admin/notifications?error=empty&template=${t.id}&audience=${d.audience}`);
  let when: Date;
  if (d.schedule === "now") when = new Date();
  else if (d.schedule === "tomorrow") {
    const k = new Date(Date.now() + 5 * 3600e3); // Asia/Karachi wall clock
    when = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + 1, 4, 0)); // 09:00 PKT
  } else {
    when = new Date(`${d.at}:00+05:00`);
    if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() - 60e3) redirect(`/admin/notifications?error=at&template=${t.id}`);
  }
  const [job] = await sql<{ id: number }[]>`insert into notification_jobs (school_id, template_id, channel, audience, title, body, scheduled_for, recipients, created_by)
    values (${user.schoolId}, ${t.id}, ${d.channel}, ${d.audience}, ${t.name}, ${t.body}, ${when}, ${list.length}, ${user.id}) returning id`;
  await audit(user, "notification.scheduled", "notification_job", job.id, { audience: d.audience, recipients: list.length, at: when.toISOString() });
  const sent = await deliverDueJobs(user.schoolId);
  revalidatePath("/admin/notifications");
  redirect(`/admin/notifications?${sent ? "sent" : "scheduled"}=${job.id}`);
}

export async function cancelJob(id: number) {
  const user = await requireSchoolUser(["school_admin"]);
  await sql`update notification_jobs set status = 'cancelled' where id = ${id} and school_id = ${user.schoolId} and status = 'scheduled'`;
  await audit(user, "notification.cancelled", "notification_job", id);
  redirect("/admin/notifications?cancelled=1");
}

export async function saveTemplate(id: number, form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = z.object({ name: z.string().trim().min(3).max(80), subject: z.string().trim().max(120).default(""), body: z.string().trim().min(10).max(1000) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/admin/notifications?edit=${id}&error=body`);
  const [t] = await sql<{ channel: string }[]>`select channel from notification_templates where id = ${id} and school_id = ${user.schoolId}`;
  if (!t) redirect("/admin/notifications");
  if (t.channel === "sms" && d.data.body.length > 320) redirect(`/admin/notifications?edit=${id}&error=sms_length`);
  await sql`update notification_templates set name = ${d.data.name}, subject = ${d.data.subject}, body = ${d.data.body}, enabled = ${form.get("enabled") === "on"}
    where id = ${id} and school_id = ${user.schoolId}`;
  await audit(user, "notification.template_saved", "notification_template", id);
  revalidatePath("/admin/notifications");
  redirect(`/admin/notifications?template_saved=${id}`);
}
