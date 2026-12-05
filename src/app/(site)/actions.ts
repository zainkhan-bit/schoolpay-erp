"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { sql } from "@/lib/db";
import { audit } from "@/lib/auth";
import { limitByIp } from "@/lib/rate-limit";

const schema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  phone: z.string().trim().max(30).optional().default(""),
  school_name: z.string().trim().max(120).optional().default(""),
  message: z.string().trim().min(10).max(2000),
  website: z.string().max(0).optional().default(""), // honeypot: real people leave it empty
});

/** Public contact and demo forms. Stored for the School Pay team; super admins see them in the audit trail. */
export async function sendContact(kind: "contact" | "demo", form: FormData) {
  const back = kind === "demo" ? "/demo" : "/contact";
  const d = schema.safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`${back}?error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  if (kind === "demo" && !d.data.school_name) redirect(`${back}?error=school_name`);
  const [{ recent }] = await sql<{ recent: number }[]>`select count(*)::int as recent from contact_requests where email = ${d.data.email} and created_at > now() - interval '1 hour'`;
  if (recent >= 3 || !(await limitByIp("contact", 10, 3600))) redirect(`${back}?error=rate`);
  const [r] = await sql<{ id: number }[]>`insert into contact_requests (kind, name, email, phone, school_name, message) values (${kind}, ${d.data.name}, ${d.data.email}, ${d.data.phone}, ${d.data.school_name}, ${d.data.message}) returning id`;
  await audit(null, `website.${kind}_request`, "contact_request", r.id, { school: d.data.school_name });
  redirect(`${back}?sent=1`);
}
