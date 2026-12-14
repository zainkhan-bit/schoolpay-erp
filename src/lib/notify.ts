import "server-only";
import { sql } from "./db";
import { pkr } from "./format";

export const AUDIENCES = {
  outstanding: "Parents with outstanding fees",
  all_parents: "All parents",
  absent_today: "Parents of students absent today",
  all_staff: "All staff",
} as const;
export type Audience = keyof typeof AUDIENCES;
export const CHANNELS = { sms: "SMS", whatsapp: "WhatsApp", email: "Email", push: "App notification" } as const;

export type Recipient = { user_id: number | null; name: string; phone: string; email: string; vars: Record<string, string> };

export function fill(body: string, vars: Record<string, string>) {
  return body.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k] ?? `{{${k}}}`);
}

export async function recipients(schoolId: number, audience: Audience): Promise<Recipient[]> {
  const [school] = await sql<{ name: string }[]>`select name from schools where id = ${schoolId}`;
  const base = { school_name: school?.name ?? "School", link: "schoolpay.pk/pay", date: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) };
  if (audience === "all_staff") {
    const rows = await sql<{ id: number; name: string; phone: string; email: string }[]>`select id, name, phone, email from users where school_id = ${schoolId} and status = 'active' and role not in ('parent','student')`;
    return rows.map((r) => ({ user_id: r.id, name: r.name, phone: r.phone, email: r.email, vars: { ...base, staff_name: r.name } }));
  }
  const rows = await sql<{ user_id: number | null; name: string; phone: string; email: string; student_name: string; amount: number | null; due_on: string | null }[]>`
    select g.user_id, g.name, g.phone, g.email, string_agg(distinct s.full_name, ' & ') as student_name,
      sum(i.amount - i.discount + i.fine - i.paid)::float as amount, min(i.due_on)::text as due_on
    from guardians g join students s on s.guardian_id = g.id and s.status = 'active'
    left join invoices i on i.student_id = s.id and i.status in ('unpaid','partial','overdue')
    where g.school_id = ${schoolId}
      and (${audience} <> 'outstanding' or i.id is not null)
      and (${audience} <> 'absent_today' or exists (select 1 from attendance a where a.student_id = s.id and a.on_date = current_date and a.status = 'absent'))
    group by g.id order by g.name`;
  return rows.map((r) => ({
    user_id: r.user_id, name: r.name, phone: r.phone, email: r.email,
    vars: { ...base, guardian_name: r.name, student_name: r.student_name, amount: pkr(r.amount ?? 0), due_date: r.due_on ? new Date(r.due_on).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) : "" },
  }));
}

/** Delivers any scheduled job whose time has come. Without an SMS/email provider, delivery is recorded and in-app notifications are created for recipients with accounts. */
export async function deliverDueJobs(schoolId: number) {
  const due = await sql<{ id: number; channel: keyof typeof CHANNELS; audience: Audience; title: string; body: string }[]>`
    update notification_jobs set status = 'sent', sent_at = now() where school_id = ${schoolId} and status = 'scheduled' and scheduled_for <= now()
    returning id, channel, audience, title, body`;
  for (const job of due) {
    const list = await recipients(schoolId, job.audience);
    const reachable = list.filter((r) => (job.channel === "email" ? r.email : job.channel === "push" ? r.user_id : r.phone));
    const inApp = list.filter((r) => r.user_id);
    if (inApp.length) await sql`insert into notifications ${sql(inApp.map((r) => ({ user_id: r.user_id!, title: job.title, body: fill(job.body, r.vars), link: "", category: "general" })))}`;
    // Email and WhatsApp campaigns go out through the delivery queue (logged as demo until a provider is set up).
    if ((job.channel === "email" || job.channel === "whatsapp") && reachable.length) {
      const [ss] = await sql<{ on: boolean | null }[]>`select (value->>${job.channel})::boolean as on from school_settings where school_id = ${schoolId} and key = 'notifications'`;
      if (ss?.on !== false) {
        const rows = reachable.map((r) => ({ school_id: schoolId, job_id: job.id, user_id: r.user_id, channel: job.channel, recipient: job.channel === "email" ? r.email : r.phone, category: "announcements", title: job.title, body: fill(job.body, r.vars).replace(/\\n/g, "\n"), link: "" }));
        for (let i = 0; i < rows.length; i += 1000) await sql`insert into notification_deliveries ${sql(rows.slice(i, i + 1000))}`;
      }
    }
    await sql`update notification_jobs set recipients = ${list.length}, delivered = ${job.channel === "push" ? inApp.length : 0} where id = ${job.id}`;
  }
  return due.length;
}
