"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser, requireUser } from "../auth";
import { sql } from "../db";
import { CATEGORIES, flushDeliveries, linkBase, type Category } from "../delivery";
import { rateLimit } from "../rate-limit";
import { saveSetting } from "../settings";
import { toWhatsAppNumber } from "../whatsapp";

const cats = Object.keys(CATEGORIES) as Category[];

/** A person's own alert choices: channels, WhatsApp number (with opt-in) and which topics reach them where. */
export async function saveAlertSettings(form: FormData) {
  const user = await requireUser();
  const [had] = await sql<{ email: boolean; mailbox: boolean }[]>`select email, mailbox from notification_settings where user_id = ${user.id}`;
  // A switch without a proved address is not on the form's list of choices, so what was chosen before stays.
  const choice = (name: "email" | "mailbox") => (form.get(`${name}_shown`) ? form.get(name) === "on" : had?.[name] ?? false);
  const email = choice("email"), mailbox = choice("mailbox");
  const whatsapp = form.get("whatsapp") === "on";
  const number = String(form.get("whatsapp_number") ?? "").trim().slice(0, 24);
  if (number && !toWhatsAppNumber(number)) redirect("/account/notifications?error=number");
  if (whatsapp && !number) {
    const [u] = await sql<{ phone: string }[]>`select phone from users where id = ${user.id}`;
    if (!toWhatsAppNumber(u?.phone ?? "")) redirect("/account/notifications?error=number");
  }
  const emailCats = cats.filter((c) => form.get(`email_${c}`) === "on");
  const waCats = cats.filter((c) => form.get(`wa_${c}`) === "on");
  await sql`
    insert into notification_settings (user_id, email, mailbox, whatsapp, whatsapp_number, email_categories, whatsapp_categories, updated_at)
    values (${user.id}, ${email}, ${mailbox}, ${whatsapp}, ${number}, ${emailCats}, ${waCats}, now())
    on conflict (user_id) do update set email = excluded.email, mailbox = excluded.mailbox, whatsapp = excluded.whatsapp, whatsapp_number = excluded.whatsapp_number,
      email_categories = excluded.email_categories, whatsapp_categories = excluded.whatsapp_categories, updated_at = now()`;
  await audit(user, "account.alerts_saved", "user", user.id, { email, mailbox, whatsapp, email_topics: emailCats.length, whatsapp_topics: waCats.length });
  revalidatePath("/account/notifications");
  redirect("/account/notifications?saved=1");
}

/** Sends a test alert on every channel the person has turned on, right away. */
export async function sendTestAlert() {
  const user = await requireUser();
  if (!(await rateLimit(`alert-test:${user.id}`, 5, 3600))) redirect("/account/notifications?error=limit");
  const [s] = await sql<{ on_wa: boolean; wa: string }[]>`
    select coalesce(ns.whatsapp, false) as on_wa, coalesce(nullif(ns.whatsapp_number, ''), u.phone) as wa
    from users u left join notification_settings ns on ns.user_id = u.id where u.id = ${user.id}`;
  const title = "Test alert";
  const body = "This is a test from School Pay. Alerts for fees, attendance, results and school events will arrive like this.";
  const [n] = await sql<{ id: number }[]>`insert into notifications (user_id, title, body, link, category) values (${user.id}, ${title}, ${body}, '/account/notifications', 'general') returning id`;
  const [{ mails }] = await sql<{ mails: number }[]>`select queue_emails(array[${user.id}::int], 'general', ${title}, '/account/notifications', null, null, ${n.id}) as mails`;
  const whatsapp = s.on_wa && s.wa ? 1 : 0;
  if (whatsapp) await sql`insert into notification_deliveries ${sql({ notification_id: n.id, school_id: user.schoolId, user_id: user.id, channel: "whatsapp", recipient: s.wa, category: "general", title, body, link: "/account/notifications" })}`;
  if (mails + whatsapp) await flushDeliveries(await linkBase(), 20);
  redirect(`/account/notifications?tested=${mails + whatsapp}`);
}

/** School-wide switches for the paid channels. */
export async function saveSchoolChannels(form: FormData) {
  const user = await requireSchoolUser(["school_admin"]);
  const value = { email: form.get("email") === "on", whatsapp: form.get("whatsapp") === "on" };
  await saveSetting(user.schoolId, "notifications", value);
  await audit(user, "settings.alert_channels_saved", "school", user.schoolId, value);
  revalidatePath("/admin/notifications");
  redirect("/admin/notifications?channels=1#alerts");
}

/** Push the queue out now instead of waiting for the next page load. */
export async function sendQueuedNow() {
  const user = await requireSchoolUser(["school_admin"]);
  const n = await flushDeliveries(await linkBase(), 200);
  await audit(user, "notification.queue_flushed", "school", user.schoolId, { processed: n });
  redirect(`/admin/notifications?flushed=${n}#alerts`);
}
