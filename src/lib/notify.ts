import "server-only";
import { sql } from "./db";
import { WHATSAPP_DEFAULT } from "./delivery";
import { pkr } from "./format";

export const AUDIENCES = {
  outstanding: "Parents with outstanding fees",
  all_parents: "All parents",
  absent_today: "Parents of students absent today",
  all_students: "All students",
  all_staff: "All staff",
  class_all: "One class: students and parents",
  class_parents: "One class: parents",
  class_students: "One class: students",
} as const;
export type Audience = keyof typeof AUDIENCES;
export const ofOneClass = (audience: string) => audience.startsWith("class_");
/** The alert topic a message counts as, so that people's own choices apply to it. */
export const topicOf = (audience: string) => (audience === "outstanding" ? "fees" : audience === "absent_today" ? "attendance" : "announcements");
export const CHANNELS = { sms: "SMS", whatsapp: "WhatsApp", email: "Email", push: "App notification" } as const;
/** No SMS provider is connected, so SMS can't be chosen. Old SMS messages and templates stay readable. */
export const SENDABLE = ["push", "whatsapp", "email"] as const;

/** Someone in the audience. Messages go to School Pay accounts; people without one are only counted. */
export type Recipient = { user_id: number | null; name: string; vars: Record<string, string> };

export function fill(body: string, vars: Record<string, string>) {
  return body.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k] ?? `{{${k}}}`);
}

/** With `sectionId`, the audiences of one class. The class has to belong to the school: without that nobody is found. */
export async function recipients(schoolId: number, audience: Audience, sectionId: number | null = null): Promise<Recipient[]> {
  if (ofOneClass(audience) && !sectionId) return [];
  const [school] = await sql<{ name: string }[]>`select name from schools where id = ${schoolId}`;
  const base = { school_name: school?.name ?? "School", link: "schoolpay.pk/pay", date: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) };
  if (audience === "all_staff") {
    const rows = await sql<{ id: number; name: string }[]>`select id, name from users where school_id = ${schoolId} and status = 'active' and role not in ('parent','student')`;
    return rows.map((r) => ({ user_id: r.id, name: r.name, vars: { ...base, staff_name: r.name } }));
  }
  const inClass = sectionId && ofOneClass(audience) ? sql`and s.section_id = ${sectionId} and exists (select 1 from sections se join classes c on c.id = se.class_id where se.id = s.section_id and c.school_id = ${schoolId})` : sql``;
  const families = audience === "all_students" || audience === "class_students" ? [] : await sql<{ user_id: number | null; name: string; student_name: string; amount: number | null; due_on: string | null }[]>`
    select (select u.id from users u where u.id = g.user_id and u.status = 'active') as user_id, g.name, string_agg(distinct s.full_name, ' & ') as student_name,
      sum(i.amount - i.discount + i.fine - i.paid)::float as amount, min(i.due_on)::text as due_on
    from guardians g join students s on s.guardian_id = g.id and s.status = 'active' ${inClass}
    left join invoices i on i.student_id = s.id and i.status in ('unpaid','partial','overdue')
    where g.school_id = ${schoolId}
      and (${audience} <> 'outstanding' or i.id is not null)
      and (${audience} <> 'absent_today' or exists (select 1 from attendance a where a.student_id = s.id and a.on_date = current_date and a.status = 'absent'))
    group by g.id order by g.name`;
  const students = audience !== "all_students" && audience !== "class_students" && audience !== "class_all" ? [] : await sql<{ user_id: number | null; name: string }[]>`
    select (select u.id from users u where u.id = s.user_id and u.status = 'active') as user_id, s.full_name as name
    from students s where s.school_id = ${schoolId} and s.status = 'active' ${inClass} order by s.full_name`;
  return [
    ...families.map((r) => ({
      user_id: r.user_id, name: r.name,
      vars: { ...base, guardian_name: r.name, student_name: r.student_name, amount: pkr(r.amount ?? 0), due_date: r.due_on ? new Date(r.due_on).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) : "" },
    })),
    ...students.map((r) => ({ user_id: r.user_id, name: r.name, vars: { ...base, student_name: r.name, guardian_name: r.name, amount: "", due_date: "" } })),
  ];
}
const accountsOf = (list: Recipient[]) => [...new Set(list.flatMap((r) => (r.user_id ? [r.user_id] : [])))];

/** How many accounts a channel would reach now, by each person's own settings. A count, never who or where. */
export async function reach(schoolId: number, list: Recipient[], channel: keyof typeof CHANNELS, topic: string): Promise<number> {
  const ids = accountsOf(list);
  if (channel === "push" || channel === "sms" || !ids.length) return ids.length;
  const [r] = channel === "email"
    ? await sql<{ n: number }[]>`select count(*)::int as n from email_reach(${ids}::int[], ${topic})`
    : await sql<{ n: number }[]>`select count(*)::int as n from (${whatsappNumbers(schoolId, ids, topic)}) x`;
  return r.n;
}
const whatsappNumbers = (schoolId: number, ids: number[], topic: string) => sql`
  select u.id, coalesce(nullif(ns.whatsapp_number, ''), nullif(u.phone, '')) as number from users u join notification_settings ns on ns.user_id = u.id
  left join school_settings ss on ss.school_id = u.school_id and ss.key = 'notifications'
  where u.id = any(${ids}::int[]) and u.school_id = ${schoolId} and u.status = 'active' and ns.whatsapp and coalesce((ss.value->>'whatsapp')::boolean, true)
    and ${topic} = any(coalesce(ns.whatsapp_categories, ${WHATSAPP_DEFAULT}::text[])) and coalesce(nullif(ns.whatsapp_number, ''), nullif(u.phone, '')) is not null`;

/**
 * Delivers every scheduled message whose time has come: an app notification for each account, plus email or WhatsApp for those who chose it,
 * through the delivery queue. A message is marked as sent together with what it wrote, so a crash leaves it for the next run.
 */
export async function deliverDueJobs(schoolId: number) {
  const due = await sql<{ id: number; audience: Audience; section_id: number | null }[]>`select id, audience, section_id from notification_jobs where school_id = ${schoolId} and status = 'scheduled' and scheduled_for <= now() order by id`;
  let done = 0;
  for (const { id, audience, section_id } of due) {
    // A guardian who is in the audience twice still gets one message.
    const all = await recipients(schoolId, audience, section_id), list = all.filter((r, i) => !r.user_id || all.findIndex((x) => x.user_id === r.user_id) === i);
    const accounts = accountsOf(list), topic = topicOf(audience);
    done += await sql.begin(async (tx) => {
      const [job] = await tx<{ id: number; channel: keyof typeof CHANNELS; title: string; body: string }[]>`
        update notification_jobs set status = 'sent', sent_at = now() where id = ${id} and status = 'scheduled' returning id, channel, title, body`;
      if (!job) return 0;
      // "general" keeps the in-app copy from going out on other channels as well: this message has one of its own.
      const inApp = list.filter((r) => r.user_id).map((r) => ({ user_id: r.user_id!, title: job.title, body: fill(job.body, r.vars), link: "", category: "general" }));
      for (let i = 0; i < inApp.length; i += 1000) await tx`insert into notifications ${tx(inApp.slice(i, i + 1000))}`;
      if (job.channel === "email" && accounts.length) await tx`select queue_emails(${accounts}::int[], ${topic}, ${job.title}, '/notifications', ${job.id})`;
      if (job.channel === "whatsapp" && accounts.length) {
        const numbers = new Map((await tx<{ id: number; number: string }[]>`${whatsappNumbers(schoolId, accounts, topic)}`).map((r) => [r.id, r.number]));
        const rows = list.filter((r) => r.user_id && numbers.has(r.user_id)).map((r) => ({ school_id: schoolId, job_id: job.id, user_id: r.user_id, channel: "whatsapp", recipient: numbers.get(r.user_id!)!, category: topic, title: job.title, body: fill(job.body, r.vars).replace(/\\n/g, "\n"), link: "/notifications" }));
        for (let i = 0; i < rows.length; i += 1000) await tx`insert into notification_deliveries ${tx(rows.slice(i, i + 1000))}`;
      }
      await tx`update notification_jobs set recipients = ${list.length}, delivered = ${inApp.length} where id = ${job.id}`;
      return 1;
    });
  }
  return done;
}
