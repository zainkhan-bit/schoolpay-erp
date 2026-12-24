/** A mail server that keeps what it gets, and the production build connected to it. The other tests run without a mail provider. */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type AddressInfo, type Server } from "node:net";
import { expect, type Page } from "@playwright/test";
import { db } from "./test-school";

export type Mail = { to: string; subject: string; text: string; raw: string };
const freePort = () => new Promise<number>((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => r(port)); }); });

const decode = (body: string, encoding: string) =>
  encoding === "base64" ? Buffer.from(body, "base64").toString("utf8")
    : encoding === "quoted-printable" ? Buffer.from(body.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8") : body;
const words = (v: string) => v.replace(/\?=\s+=\?/g, "?==?").replace(/=\?UTF-8\?([BQ])\?([^?]*)\?=/gi, (_, k: string, t: string) => decode(k.toUpperCase() === "Q" ? t.replace(/_/g, " ") : t, k.toUpperCase() === "Q" ? "quoted-printable" : "base64"));
function parse(to: string, raw: string): Mail {
  const subject = words(raw.match(/^Subject: ([\s\S]*?)\r\n(?![ \t])/m)?.[1].replace(/\r\n[ \t]+/g, " ") ?? "");
  const part = raw.match(/Content-Type: text\/plain[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/), head = raw.slice(raw.indexOf("Content-Type: text/plain"));
  return { to, subject, raw, text: part ? decode(part[1], head.match(/Content-Transfer-Encoding: (\S+)/)?.[1] ?? "7bit") : raw };
}

export type MailSite = Awaited<ReturnType<typeof mailSite>>;
export async function mailSite(env: Record<string, string> = {}) {
  const inbox: Mail[] = [];
  /** Addresses the mail server refuses, for delivery problems. */
  const refuse = new Set<string>();
  const smtp: Server = createServer((c) => {
    let to = "", data = false, buffer = "";
    c.on("error", () => {});
    c.write("220 test\r\n");
    c.on("data", (chunk) => {
      buffer += chunk.toString("latin1");
      for (;;) {
        if (data) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          inbox.push(parse(to, buffer.slice(0, end + 2).replace(/^\.\./gm, ".")));
          buffer = buffer.slice(end + 5); data = false; c.write("250 kept\r\n");
          continue;
        }
        const nl = buffer.indexOf("\r\n");
        if (nl < 0) return;
        const line = buffer.slice(0, nl); buffer = buffer.slice(nl + 2);
        if (/^EHLO/i.test(line)) c.write("250-test\r\n250 AUTH PLAIN LOGIN\r\n");
        else if (/^AUTH/i.test(line)) c.write("235 ok\r\n");
        else if (/^RCPT TO:/i.test(line)) { to = line.match(/<([^>]*)>/)![1].toLowerCase(); c.write(refuse.has(to) ? "550 no such mailbox\r\n" : "250 ok\r\n"); }
        else if (/^DATA/i.test(line)) { data = true; c.write("354 go\r\n"); }
        else if (/^QUIT/i.test(line)) c.end("221 bye\r\n");
        else c.write("250 ok\r\n");
      }
    });
  });
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  const port = await freePort(), base = `http://localhost:${port}`;
  let output = "";
  const app: ChildProcess = spawn("node", [".next/standalone/server.js"], {
    env: { ...process.env, DATABASE_URL: process.env.APP_DATABASE_URL, PORT: String(port), HOSTNAME: "127.0.0.1", NODE_ENV: "production", APP_URL: base, DEMO_EMAIL_DOMAINS: "none.test",
      SMTP_HOST: "127.0.0.1", SMTP_PORT: String((smtp.address() as AddressInfo).port), SMTP_USER: "tests", SMTP_PASS: "local-tests-only", MAIL_FROM: "School Pay <no-reply@e2e.test>", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const o of [app.stdout!, app.stderr!]) o.on("data", (d) => { output += d; });
  await expect.poll(() => fetch(`${base}/api/health`).then((r) => r.status, () => 0), { timeout: 25_000 }).toBe(200);
  const mailsTo = (address: string) => inbox.filter((m) => m.to === address.toLowerCase());
  return {
    base, inbox, refuse, mailsTo, output: () => output,
    /** The newest message to an address whose subject matches. */
    mail: async (address: string, subject: RegExp) => {
      await expect.poll(() => mailsTo(address).filter((m) => subject.test(m.subject)).length, { timeout: 10_000, message: `mail to ${address} about ${subject}` }).toBeGreaterThan(0);
      return mailsTo(address).filter((m) => subject.test(m.subject)).at(-1)!;
    },
    /** Long enough for work that runs after an answer to have sent something. */
    settle: () => new Promise((r) => setTimeout(r, 700)),
    /** Sends what waits in the alert queue now. */
    flush: () => fetch(`${base}/api/cron/notifications`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }).then((r) => expect(r.status).toBe(200)),
    stop: () => { app.kill("SIGKILL"); smtp.close(); },
  };
}
export const linkIn = (m: Mail) => m.text.match(/https?:\/\/\S+/)![0];

/** Makes an address a proved one without going through a mailbox. */
export const proveEmail = (userId: number, address: string, kind: "personal" | "mailbox" = "personal") =>
  db`insert into user_emails (user_id, kind, address, verified_at) values (${userId}, ${kind}, ${address}, now())`;

export async function signInAt(page: Page, base: string, identifier: string, password: string) {
  await page.context().clearCookies();
  await page.goto(`${base}/login`);
  await page.fill("#email", identifier);
  await page.fill("#password", password);
  await page.click("button[type=submit]");
  await page.waitForURL((u) => !u.pathname.startsWith("/login") || u.searchParams.has("error"));
}
