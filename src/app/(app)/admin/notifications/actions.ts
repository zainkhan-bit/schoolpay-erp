"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { AUDIENCES, deliverDueJobs, fill, ofOneClass, recipients, SENDABLE, type Audience } from "@/lib/notify";

const schema = z.object({
  template: z.coerce.number().int().positive(),
  channel: z.enum(SENDABLE),
  audience: z.enum(Object.keys(AUDIENCES) as [Audience]),
  section_id: z.coerce.number().int().nonnegative().default(0),
  schedule: z.enum(["now", "tomorrow", "custom"]),
  at: z.string().optional(),
});

async function load(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const d = schema.safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`/admin/notifications?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const [t] = await sql<{ id: number; name: string; subject: string; body: string; enabled: boolean }[]>`select id, name, subject, body, enabled from notification_templates where id = ${d.data.template} and school_id = ${user.schoolId}`;
  if (!t) redirect("/admin/notifications?error=template");
  const [section] = ofOneClass(d.data.audience) ? await sql<{ id: number }[]>`select se.id from sections se join classes c on c.id = se.class_id where se.id = ${d.data.section_id} and c.school_id = ${user.schoolId}` : [];
  const here = `template=${t.id}&channel=${d.data.channel}&audience=${d.data.audience}${section ? `&section_id=${section.id}` : ""}`;
  if (ofOneClass(d.data.audience) && !section) redirect(`/admin/notifications?error=section_id&${here}`);
  return { user, d: d.data, t, here, sectionId: section?.id ?? null };
}

export async function sendTest(form: FormData) {
  const { user, d, t, here, sectionId } = await load(form);
  const [sample] = await recipients(user.schoolId, d.audience, sectionId);
  const body = fill(t.body, sample?.vars ?? {});
  await sql`insert into notifications (user_id, title, body, link) values (${user.id}, ${`Test: ${t.name}`}, ${body}, '/admin/notifications')`;
  await sql`insert into notification_jobs (school_id, template_id, channel, audience, title, body, scheduled_for, status, recipients, delivered, created_by, sent_at)
    values (${user.schoolId}, ${t.id}, ${d.channel}, ${d.audience}, ${`Test: ${t.name}`}, ${t.body}, now(), 'test', 1, 1, ${user.id}, now())`;
  await audit(user, "notification.test_sent", "notification_template", t.id);
  redirect(`/admin/notifications?tested=1&${here}`);
}

export async function scheduleNotification(form: FormData) {
  const { user, d, t, here, sectionId } = await load(form);
  if (!t.enabled) redirect(`/admin/notifications?error=disabled&template=${t.id}`);
  const list = await recipients(user.schoolId, d.audience, sectionId);
  if (!list.some((r) => r.user_id)) redirect(`/admin/notifications?error=empty&${here}`);
  let when: Date;
  if (d.schedule === "now") when = new Date();
  else if (d.schedule === "tomorrow") {
    const k = new Date(Date.now() + 5 * 3600e3); // Asia/Karachi wall clock
    when = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + 1, 4, 0)); // 09:00 PKT
  } else {
    when = new Date(`${d.at}:00+05:00`);
    if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() - 60e3) redirect(`/admin/notifications?error=at&template=${t.id}`);
  }
  // A double click, or a form sent again, must not tell a whole class twice.
  const [job] = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`notify:${user.schoolId}`}))`;
    const [same] = await tx<{ id: number }[]>`select id from notification_jobs where school_id = ${user.schoolId} and status in ('scheduled','sent') and channel = ${d.channel} and audience = ${d.audience}
      and section_id is not distinct from ${sectionId} and title = ${t.name} and body = ${t.body} and created_at > now() - interval '1 minute' limit 1`;
    if (same) return [];
    return tx<{ id: number }[]>`insert into notification_jobs (school_id, template_id, channel, audience, section_id, title, body, scheduled_for, recipients, created_by)
      values (${user.schoolId}, ${t.id}, ${d.channel}, ${d.audience}, ${sectionId}, ${t.name}, ${t.body}, ${when}, ${list.length}, ${user.id}) returning id`;
  });
  if (!job) redirect(`/admin/notifications?error=again&${here}`);
  await audit(user, "notification.scheduled", "notification_job", job.id, { audience: d.audience, sectionId, recipients: list.length, at: when.toISOString() });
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
