import "server-only";
import { recheckDue } from "./online-payments";
import { after } from "next/server";
import { asWorker, sql } from "./db";
import { appUrl, isDemoAddress, mailEnabled, sendAlertEmail, sendNotificationEmail } from "./mailer";
import { sendWhatsApp, whatsappEnabled, type SendResult } from "./whatsapp";

/** What alerts are about. Each in-app notification gets one, and people choose per channel which ones reach them. */
export const CATEGORIES = {
  fees: "Fee vouchers, payments and reminders",
  attendance: "Absences and late arrivals",
  results: "Exam results and report cards",
  events: "Calendar events and holidays",
  announcements: "School announcements",
  leave: "Leave requests and approvals",
  homework: "Homework and learning resources",
  transport: "School bus updates",
  staff: "Cover lessons, payslips and staff matters",
  messages: "New messages in the inbox",
  library: "Library books due and fines",
  admissions: "New admission applications",
} as const;
export type Category = keyof typeof CATEGORIES;
export const EMAIL_DEFAULT: Category[] = ["fees", "attendance", "results", "events", "announcements", "leave", "homework", "transport", "staff", "messages", "library", "admissions"];
export const WHATSAPP_DEFAULT: Category[] = ["fees", "attendance", "results", "events", "announcements", "leave", "transport"];

/** What an alert email says. A notification's own title can carry an amount or a mark, so only a school-wide notice keeps its title. */
const HEADLINE: Record<string, string> = {
  fees: "There is an update about fees", attendance: "There is an attendance update", results: "Exam results are available", events: "There is news in the school calendar",
  leave: "There is an update about leave", homework: "There is a homework update", transport: "There is a school bus update", staff: "There is an update for staff", messages: "You have a new message",
  library: "There is a library update", admissions: "There is an admissions update", reports: "Your weekly School Pay reports are ready",
};
export const emailHeadline = (category: string, title: string) =>
  HEADLINE[category] ?? (category === "announcements" ? title.replace(/^Notice: /, "").slice(0, 120) : title === "Test alert" ? title : "You have a new notification");

/** Base address used in links inside emails and WhatsApp messages. */
export async function linkBase() {
  try {
    return await appUrl();
  } catch {
    return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  }
}

type Row = { id: number; wanted: boolean; user_id: number | null; category: string; channel: "email" | "whatsapp"; recipient: string; title: string; body: string; link: string; name: string | null; school: string | null };

async function deliver(r: Row, base: string): Promise<SendResult | { status: "skipped"; error: string; id?: string; permanent?: boolean }> {
  if (!r.wanted) return { status: "skipped", error: "Switched off, or the address changed" };
  const link = r.link.startsWith("/") ? `${base}${r.link === "/" ? "" : r.link}` || base : `${base}/notifications`;
  const school = r.school ?? "School Pay";
  if (r.channel === "whatsapp") return sendWhatsApp(r.recipient, { school, title: r.title, body: r.body || r.title, link });
  if (!mailEnabled() || isDemoAddress(r.recipient)) return { status: "demo" };
  const settings = `${base}/account/notifications`, name = r.name ?? "there";
  const res = r.user_id === null ? await sendNotificationEmail(r.recipient, { name, school, title: r.title, body: r.body || r.title, link, settings })
    : await sendAlertEmail(r.recipient, { name, school, headline: emailHeadline(r.category, r.title), link, settings });
  return res === "failed" ? { status: "failed", error: "The email server refused the message" } : { status: res };
}

/**
 * Send what is waiting in the delivery queue. Safe to run from several servers at once:
 * rows are claimed with SKIP LOCKED, stuck rows are picked up again after 10 minutes and failures are retried up to 3 times.
 */
export const flushDeliveries = (base: string, max = 100) => asWorker(() => flush(base, max));

async function flush(base: string, max: number): Promise<number> {
  const rows = await sql<Row[]>`
    with picked as (
      select id from notification_deliveries
      where status = 'queued'
        or (status = 'sending' and sent_at < now() - interval '10 minutes')
        or (status = 'failed' and attempts < 3 and sent_at < now() - interval '5 minutes' and created_at > now() - interval '1 day')
      order by id limit ${max} for update skip locked
    )
    update notification_deliveries d set status = 'sending', attempts = d.attempts + 1, sent_at = now()
    from picked where d.id = picked.id
    returning d.id, d.user_id, d.category, delivery_wanted(d.id) as wanted, d.channel, d.recipient, d.title, d.body, d.link,
      (select name from users where id = d.user_id) as name, (select name from schools where id = d.school_id) as school`;
  for (let i = 0; i < rows.length; i += 8) {
    const batch = rows.slice(i, i + 8);
    const results = await Promise.all(batch.map((r) => deliver(r, base).catch((e): Awaited<ReturnType<typeof deliver>> => ({ status: "failed", error: String(e).slice(0, 300) }))));
    await Promise.all(batch.map((r, j) => {
      const x = results[j];
      return sql`update notification_deliveries set status = ${x.status}, error = ${x.error ?? ""}, provider_id = ${x.id ?? ""}, sent_at = now(),
        attempts = case when ${Boolean(x.permanent)} then greatest(attempts, 3) else attempts end where id = ${r.id}`;
    }));
  }
  return rows.length;
}

let lastKick = 0;
let running = false;

/**
 * Called on signed-in requests: after the response is sent, recheck online payments that are due and push out anything queued.
 * Throttled to once every few seconds per server; the cron route is the backstop.
 */
export async function kickDeliveries() {
  const now = Date.now();
  if (running || now - lastKick < 4000) return;
  lastKick = now;
  const base = await linkBase();
  after(async () => {
    if (running) return;
    running = true;
    try {
      // Payments first: a confirmed one queues the family's receipt alert.
      await recheckDue(4);
      await flushDeliveries(base);
    } catch (e) {
      console.error("[notify] delivery failed:", e instanceof Error ? e.message : e);
    } finally {
      running = false;
    }
  });
}

/** Queue a message for someone without an account (an applicant, a guardian with no portal login). */
export async function queueDirect(v: { schoolId: number; channel: "email" | "whatsapp"; recipient: string; title: string; body: string; link?: string; category: string; jobId?: number }) {
  if (!v.recipient.trim()) return false;
  const [ss] = await sql<{ on: boolean | null }[]>`select (value->>${v.channel})::boolean as on from school_settings where school_id = ${v.schoolId} and key = 'notifications'`;
  if (ss?.on === false) return false;
  await sql`insert into notification_deliveries (school_id, job_id, channel, recipient, category, title, body, link)
    values (${v.schoolId}, ${v.jobId ?? null}, ${v.channel}, ${v.recipient.trim()}, ${v.category}, ${v.title}, ${v.body}, ${v.link ?? ""})`;
  return true;
}

export const channelStatus = () => ({ email: mailEnabled(), whatsapp: whatsappEnabled() });
