import "server-only";
import { headers } from "next/headers";
import nodemailer, { type Transporter } from "nodemailer";
import { LEGAL } from "./legal";

/**
 * Outgoing email over SMTP (Gmail app password, Outlook, Brevo, any provider).
 * Set SMTP_HOST, SMTP_USER and SMTP_PASS (plus optional SMTP_PORT and MAIL_FROM).
 * Without them the app runs in demo mode and shows codes and links on screen instead.
 */
export const mailEnabled = () => Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

/**
 * Email domains of the public demo accounts. Their codes and links may be shown on screen when no email provider is set up.
 * In production none are, unless DEMO_EMAIL_DOMAINS is set on purpose (for a separate demo deployment).
 */
const DEV_DEMO_DOMAINS = "cedar.edu.pk,beacon.edu.pk,schoolpay.pk";
const demoDomains = () => (process.env.DEMO_EMAIL_DOMAINS ?? (process.env.NODE_ENV === "production" ? "" : DEV_DEMO_DOMAINS)).split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
export const showCodesOnScreen = (email: string) => !mailEnabled() && demoDomains().includes(email.split("@")[1]?.toLowerCase() ?? "");

let transport: Transporter | null = null;
function getTransport() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT ?? 465);
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transport;
}

/** Absolute site address for links in emails: APP_URL, else the address the request came in on. */
export async function appUrl() {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const SAFE_NOTE = "If you did not ask for this, you can ignore this email. Your account stays safe.";

function layout(title: string, bodyHtml: string, footer = esc(SAFE_NOTE)) {
  return `<!doctype html><html><body style="margin:0;background:#f4f7f6;font-family:Arial,sans-serif;color:#172b33">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table width="480" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;border:1px solid #dfe7e5">
<tr><td style="padding:28px 32px 8px"><span style="display:inline-block;width:36px;height:36px;border-radius:18px;background:#0d5f59;color:#fff;font-weight:bold;text-align:center;line-height:36px;font-size:13px">SP</span>
<span style="font-weight:bold;font-size:16px;margin-left:8px;vertical-align:middle">School Pay</span></td></tr>
<tr><td style="padding:8px 32px 28px"><h1 style="font-size:20px;margin:12px 0">${esc(title)}</h1>${bodyHtml}
<p style="font-size:12px;color:#52646b;margin-top:28px">${footer}</p></td></tr>
</table></td></tr></table></body></html>`;
}

export type MailResult = "sent" | "demo" | "failed";

/** Demo accounts use made-up domains: never send real mail to them. */
export const isDemoAddress = (email: string) => demoDomains().includes(email.split("@")[1]?.toLowerCase() ?? "");

async function send(to: string, subject: string, text: string, html: string, replyTo?: string): Promise<MailResult> {
  if (!mailEnabled()) return "demo";
  try {
    await getTransport().sendMail({ from: process.env.MAIL_FROM || `School Pay <${process.env.SMTP_USER}>`, to, subject, text, html, ...(replyTo ? { replyTo } : {}) });
    return "sent";
  } catch (e) {
    console.error("[mail] send failed:", e instanceof Error ? e.message : e);
    return "failed";
  }
}

/** The email about an in-app notification: that there is something, and where. Amounts, marks and names stay behind the sign-in. */
export function sendAlertEmail(to: string, v: { name: string; school: string; headline: string; link: string; settings: string }) {
  const note = "The details are in your School Pay account. Sign in to read them.";
  return send(
    to,
    `${v.headline} · ${v.school}`,
    `Hi ${v.name},\n\n${v.headline}. ${note}\n\nOpen in School Pay: ${v.link}\n\nChange which alerts you get: ${v.settings}`,
    layout(v.headline, `<p style="font-size:14px">Hi ${esc(v.name)},</p><p style="font-size:14px">${note}</p>
<p style="margin:24px 0"><a href="${esc(v.link)}" style="background:#0d5f59;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:12px;display:inline-block">Open in School Pay</a></p>
<p style="font-size:12px;color:#52646b">${esc(v.school)}</p>`, `You get this because email alerts are on for your account. <a href="${esc(v.settings)}" style="color:#0d5f59">Change your alert settings</a>.`),
  );
}

/** A full message to someone without an account, such as an applicant: there is no portal page to send them to. */
export function sendNotificationEmail(to: string, v: { name: string; school: string; title: string; body: string; link: string; settings: string }) {
  return send(
    to,
    `${v.title} · ${v.school}`,
    `Hi ${v.name},\n\n${v.title}\n${v.body}\n\nOpen in School Pay: ${v.link}\n\nChange which alerts you get: ${v.settings}`,
    layout(v.title, `<p style="font-size:14px">Hi ${esc(v.name)},</p><p style="font-size:14px;white-space:pre-wrap">${esc(v.body)}</p>
<p style="margin:24px 0"><a href="${esc(v.link)}" style="background:#0d5f59;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:12px;display:inline-block">Open in School Pay</a></p>
<p style="font-size:12px;color:#52646b">${esc(v.school)}</p>`, `You get this because alerts are on for your account. <a href="${esc(v.settings)}" style="color:#0d5f59">Change your alert settings</a>.`),
  );
}

export function sendCodeEmail(to: string, name: string, code: string) {
  return send(
    to,
    `${code} is your School Pay sign-in code`,
    `Hi ${name},\n\nYour School Pay sign-in code is ${code}. It expires in 10 minutes.\n\nIf you did not try to sign in, change your password.`,
    layout("Your sign-in code", `<p style="font-size:14px">Hi ${esc(name)}, use this code to finish signing in. It expires in 10 minutes.</p>
<p style="font-size:32px;font-weight:bold;letter-spacing:8px;background:#ddf2ea;color:#0d5f59;border-radius:12px;padding:16px;text-align:center">${code}</p>
<p style="font-size:12px;color:#52646b">Never share this code. School Pay staff will never ask for it.</p>`),
  );
}

export function sendLinkEmail(to: string, name: string, kind: "reset" | "invite", link: string, schoolName?: string | null) {
  const invite = kind === "invite";
  const title = invite ? `You're invited to ${schoolName ?? "School Pay"}` : "Reset your password";
  const intro = invite
    ? `${schoolName ?? "Your school"} has created a School Pay account for you. Choose a password to get started. This link works for 7 days.`
    : "We received a request to reset your School Pay password. This link works for 30 minutes and can be used once.";
  const button = invite ? "Set my password" : "Reset password";
  return send(
    to,
    title,
    `Hi ${name},\n\n${intro}\n\n${link}`,
    layout(title, `<p style="font-size:14px">Hi ${esc(name)}, ${esc(intro)}</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#0d5f59;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:12px;display:inline-block">${button}</a></p>
<p style="font-size:12px;color:#52646b;word-break:break-all">Or open this link: ${esc(link)}</p>`),
  );
}

/** The link that proves a mailbox. It only works for the account that asked, after signing in. */
export function sendVerifyEmail(to: string, name: string, link: string, mailbox: boolean) {
  const what = mailbox ? "school mailbox" : "personal email";
  const intro = `confirm that this is your ${what} for School Pay. The link works for 24 hours, once, and asks you to be signed in to your own account.`;
  const title = `Confirm your ${what}`;
  return send(
    to,
    title,
    `Hi ${name},\n\nPlease ${intro}\n\n${link}\n\nIf you did not ask for this, ignore this email. Nothing changes until the link is confirmed.`,
    layout(title, `<p style="font-size:14px">Hi ${esc(name)}, please ${esc(intro)}</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#0d5f59;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:12px;display:inline-block">Confirm this address</a></p>
<p style="font-size:12px;color:#52646b;word-break:break-all">Or open this link: ${esc(link)}</p>`, "If you did not ask for this, ignore this email. Nothing changes until the link is confirmed."),
  );
}

/** Someone entered an address that already belongs to an account. Only its owner is told, never the person who typed it. */
export function sendAddressInUseEmail(to: string) {
  const title = "This address is already in use";
  const text = "Someone tried to add this email address to another School Pay account. It already belongs to an account, so nothing was changed. If it was you, sign in to the account that has it, or use a different address.";
  return send(to, title, text, layout(title, `<p style="font-size:14px">${esc(text)}</p>`, "You do not need to do anything."));
}

export function sendSecurityEmail(to: string, name: string, what: string, detail: string) {
  return send(
    to,
    `Security alert: ${what}`,
    `Hi ${name},\n\n${what}. ${detail}\n\nIf this was not you, reset your password right away.`,
    layout(what, `<p style="font-size:14px">Hi ${esc(name)}, ${esc(detail)}</p><p style="font-size:14px">If this was not you, reset your password right away.</p>`),
  );
}

/** Email a new user their "set your password" link. Admins still see the link on screen as a fallback. */
export async function emailInvite(userId: number, token: string): Promise<MailResult> {
  const { sql } = await import("./db");
  const [u] = await sql<{ email: string; name: string; school: string | null }[]>`
    select u.email, u.name, s.name as school from users u left join schools s on s.id = u.school_id where u.id = ${userId}`;
  if (!u) return "failed";
  return sendLinkEmail(u.email, u.name, "invite", `${await appUrl()}/reset-password?token=${token}`, u.school);
}

/** Where demo bookings and website messages are emailed: TEAM_EMAIL, else the public support address. */
export const teamEmail = () => process.env.TEAM_EMAIL?.trim() || LEGAL.email;

/** Tell the School Pay team about a new demo booking or website message. Replying goes straight to the visitor. */
export function sendTeamRequestEmail(r: { kind: "contact" | "demo"; name: string; email: string; phone: string; school: string; city: string; when: string; message: string; link: string }) {
  const demo = r.kind === "demo";
  const title = demo ? `New demo booking: ${r.school}` : `New website message from ${r.name}`;
  const rows: [string, string][] = [["Name", r.name], ["Email", r.email], ["Phone", r.phone || "—"], ["School", r.school || "—"], ...(demo ? [["City", r.city || "—"], ["Preferred time", r.when || "Any time"]] as [string, string][] : [])];
  const text = `${title}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${r.message || "(no message)"}\n\nOpen in School Pay: ${r.link}\nReply to this email to answer ${r.name} directly.`;
  const table = rows.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#52646b;font-size:13px">${esc(k)}</td><td style="padding:4px 0;font-size:13px;font-weight:bold">${esc(v)}</td></tr>`).join("");
  return send(
    teamEmail(),
    title,
    text,
    layout(title, `<table cellpadding="0" cellspacing="0">${table}</table>${r.message ? `<p style="font-size:14px;white-space:pre-wrap;background:#f4f7f6;border-radius:12px;padding:12px">${esc(r.message)}</p>` : ""}
<p style="margin:24px 0"><a href="${esc(r.link)}" style="background:#0d5f59;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:12px;display:inline-block">Open in School Pay</a></p>`, "Reply to this email to answer the visitor directly."),
    r.email,
  );
}
