"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { asPublic, sql } from "@/lib/db";
import { audit } from "@/lib/auth";
import { DEMO_SLOTS, preferredTime } from "@/lib/demo-requests";
import { appUrl, sendTeamRequestEmail } from "@/lib/mailer";
import { limitByIp } from "@/lib/rate-limit";
import { todayISO } from "@/lib/format";

const schema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  phone: z.string().trim().max(30).optional().default(""),
  school_name: z.string().trim().max(120).optional().default(""),
  city: z.string().trim().max(60).optional().default(""),
  preferred_date: z.union([z.literal(""), z.iso.date()]).optional().default(""),
  preferred_slot: z.union([z.literal(""), z.enum(DEMO_SLOTS)]).optional().default(""),
  message: z.string().trim().max(2000).optional().default(""),
  website: z.string().max(0).optional().default(""), // honeypot: real people leave it empty
});

/** Public contact and demo forms. Saved for the School Pay team, shown in Super Admin → Demo requests, and emailed to the team. */
export async function sendContact(kind: "contact" | "demo", form: FormData) {
  return asPublic(() => sendContactStep(kind, form));
}
async function sendContactStep(kind: "contact" | "demo", form: FormData) {
  const back = kind === "demo" ? "/demo" : "/contact";
  const d = schema.safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`${back}?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const v = d.data;
  if (kind === "demo") {
    if (!v.school_name) redirect(`${back}?error=school_name`);
    if (v.phone.replace(/\D/g, "").length < 10) redirect(`${back}?error=phone`);
    if (v.city.length < 2) redirect(`${back}?error=city`);
    if (v.preferred_date && v.preferred_date < todayISO()) redirect(`${back}?error=preferred_date`);
  } else if (v.message.length < 10) redirect(`${back}?error=message`);
  const [{ recent }] = await sql<{ recent: number }[]>`select count(*)::int as recent from contact_requests where email = ${v.email} and created_at > now() - interval '1 hour'`;
  if (recent >= 3 || !(await limitByIp("contact", 10, 3600))) redirect(`${back}?error=rate`);
  const date = kind === "demo" && v.preferred_date ? v.preferred_date : null;
  const slot = kind === "demo" ? v.preferred_slot : "";
  const [r] = await sql<{ id: number }[]>`
    insert into contact_requests (kind, name, email, phone, school_name, city, preferred_date, preferred_slot, message)
    values (${kind}, ${v.name}, ${v.email}, ${v.phone}, ${v.school_name}, ${kind === "demo" ? v.city : ""}, ${date}, ${slot}, ${v.message}) returning id`;
  const title = kind === "demo" ? "New demo booking" : "New website message";
  await sql`select notify_platform(${title}, ${kind === "demo" ? `${v.school_name} · ${v.city}` : v.name}, ${`/platform/demo-requests?open=${r.id}`})`;
  await audit(null, `website.${kind}_request`, "contact_request", r.id, { school: v.school_name });
  const link = `${await appUrl()}/platform/demo-requests?open=${r.id}`;
  // Email after the response so the visitor never waits on the mail server.
  after(async () => {
    const res = await sendTeamRequestEmail({ kind, name: v.name, email: v.email, phone: v.phone, school: v.school_name, city: kind === "demo" ? v.city : "", when: preferredTime(date, slot), message: v.message, link });
    if (res === "failed") console.error("[contact] team email failed for request", r.id);
  });
  redirect(`${back}?sent=1`);
}
