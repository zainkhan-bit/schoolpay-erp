/**
 * Several server processes sharing one port and one database (scripts/start-cluster.mjs): sessions, retried payments and jobs across
 * processes, a process that dies under traffic, a database without free connections, and an orderly stop.
 * This covers the loss of a worker process. It does not cover the loss of a machine or a region.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer, type AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { onlineSchool, SIMULATOR, type OnlineSchool } from "./online-school";
import { db } from "./test-school";

test.skip(!SIMULATOR, "Uses a school with online payments");
test.describe.configure({ mode: "serial" });
const WORKERS = 3, POOL = 4;
let s: OnlineSchool, cluster: ChildProcess, base = "", output = "", staff = "", family = "";
const log = () => output.split("\n").filter((l) => l.startsWith('{"event"')).map((l) => JSON.parse(l) as { event: string; pid?: number });
/** Every call on a connection of its own, so the workers take turns. */
const open = (path: string, init: RequestInit & { as?: string } = {}) =>
  fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(30_000), ...init, headers: { connection: "close", ...(init.as ? { cookie: `sp_session=${init.as}` } : {}), ...init.headers } });
const session = async (userId: number) => {
  const token = randomBytes(32).toString("base64url");
  await db`insert into sessions (id, user_id, user_agent, expires_at) values (${createHash("sha256").update(token).digest("hex")}, ${userId}, 'multi-instance', now() + interval '1 hour')`;
  return token;
};
const healthy = () => expect.poll(() => open("/api/health").then((r) => r.status, () => 0), { timeout: 25_000 }).toBe(200);
/** Sends a page's form the way a browser does before its JavaScript runs, so the very same request can be repeated. */
async function formOf(path: string, as: string, fields: Record<string, string>) {
  const html = await (await open(path, { as })).text(), form = html.match(/<form[^>]*>(?:(?!<\/form>)[\s\S])*name="amount"[\s\S]*?<\/form>/)![0], decode = (v: string) => v.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
  const all: Record<string, string> = {};
  for (const [tag] of form.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) all[decode(tag.match(/ name="([^"]*)"/)![1])] = decode(tag.match(/ value="([^"]*)"/)?.[1] ?? "");
  Object.assign(all, fields);
  return () => { const body = new FormData(); for (const [k, v] of Object.entries(all)) body.set(k, v); return open(path, { method: "POST", body, as, headers: { origin: base } }); };
}

test.beforeAll(async () => {
  s = await onlineSchool("cluster");
  [staff, family] = await Promise.all([session(s.accountant.id), session(s.parent.id)]);
  const probe = createServer(), port = await new Promise<number>((r) => probe.listen(0, () => { const p = (probe.address() as AddressInfo).port; probe.close(() => r(p)); }));
  base = `http://127.0.0.1:${port}`;
  cluster = spawn("node", ["scripts/start-cluster.mjs"], { env: { ...process.env, DATABASE_URL: process.env.APP_DATABASE_URL, WEB_CONCURRENCY: String(WORKERS), DB_POOL_MAX: String(POOL), DB_WAIT_MS: "3000", PORT: String(port), HOSTNAME: "127.0.0.1", NODE_ENV: "production" }, stdio: ["ignore", "pipe", "pipe"] });
  for (const o of [cluster.stdout!, cluster.stderr!]) o.on("data", (d) => { output += d; });
  await expect.poll(() => log().filter((l) => l.event === "worker.ready").length, { timeout: 25_000 }).toBe(WORKERS);
  await healthy();
});
test.afterAll(async () => { if (cluster?.exitCode === null) cluster.kill("SIGKILL"); });

test("one sign-in works on every worker, and signing out ends it on all of them", async () => {
  const answers = await Promise.all(Array.from({ length: 24 }, () => open("/accountant/cash-book", { as: staff })));
  expect(new Set(answers.map((r) => r.status))).toEqual(new Set([200]));
  const gone = await session(s.second.id);
  expect((await open("/accountant/cash-book", { as: gone })).status).toBe(200);
  await db`delete from sessions where id = ${createHash("sha256").update(gone).digest("hex")}`;
  for (const r of await Promise.all(Array.from({ length: 12 }, () => open("/accountant/cash-book", { as: gone })))) expect(r.headers.get("location") ?? await r.text()).toContain("/session-expired");
});

test("a payment sent ten times to all workers is posted once, at the counter and by the gateway", async () => {
  const inv = await s.invoice(3000), online = await s.invoice(2500);
  const send = await formOf(`/accountant/collect?student=${s.studentId}`, staff, { student_id: String(s.studentId), amount: "3000", method: "cash", reference: "" });
  await Promise.all(Array.from({ length: 10 }, send));
  expect(await s.state(inv.id)).toMatchObject({ status: "paid", paid: 3000 });
  expect((await s.state(inv.id)).payments).toHaveLength(1);

  const intent = `pi_${randomBytes(12).toString("hex")}`, body = JSON.stringify({ event_id: randomUUID(), intent_id: intent, status: "succeeded", amount: 2500, provider_ref: "JC-CLUSTER" }), t = Math.floor(Date.now() / 1000);
  await db`insert into payment_intents (id, school_id, invoice_id, amount, gateway, status) values (${intent}, ${s.id}, ${online.id}, 2500, 'JazzCash', 'processing')`;
  const signature = `t=${t},v1=${createHmac("sha256", process.env.PAYMENT_WEBHOOK_SECRET_JAZZCASH!).update(`${t}.${body}`).digest("hex")}`;
  const answers = await Promise.all(Array.from({ length: 10 }, () => open("/api/payments/webhook/jazzcash", { method: "POST", body, headers: { "content-type": "application/json", "x-schoolpay-signature": signature } })));
  expect(new Set(answers.map((r) => r.status))).toEqual(new Set([200]));
  expect((await s.state(online.id)).payments).toHaveLength(1);
  expect(await s.ledger()).toBe(2500);
});

test("the same jobs started on all workers at once do everything once", async () => {
  await db`insert into user_emails (user_id, kind, address, verified_at) values (${s.parent.id}, 'personal', ${`${s.run}-cluster@home.test`}, now())`;
  await db`insert into notification_settings (user_id, email) values (${s.parent.id}, true)`;
  const [job] = await db<{ id: number }[]>`insert into notification_jobs (school_id, channel, audience, title, body, status, scheduled_for) values (${s.id}, 'email', 'all_parents', 'Cluster notice', 'Hello', 'scheduled', now()) returning id`;
  const auth = { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } };
  const answers = await Promise.all(["notifications", "payments", "subscriptions"].flatMap((j) => Array.from({ length: 4 }, () => open(`/api/cron/${j}`, auth))));
  expect(answers.map((r) => r.status).filter((x) => x !== 200)).toEqual([]);
  const sent = await db<{ n: number; attempts: number }[]>`select count(*)::int as n, max(attempts) as attempts from notification_deliveries where job_id = ${job.id} group by user_id`;
  expect(sent.length).toBeGreaterThan(0);
  for (const x of sent) expect(x).toMatchObject({ n: 1, attempts: 1 });
  expect(await db`select school_id, period_start from platform_invoices where kind = 'renewal' and period_start is not null and status in ('open','overdue') group by 1, 2 having count(*) > 1`).toEqual([]);
});

test("a worker that is killed under traffic is replaced, and the site keeps answering", async () => {
  const before = log().filter((l) => l.event === "worker.ready").map((l) => l.pid!), t0 = Date.now(), end = t0 + 8000, results: { at: number; ms: number; status: number }[] = [];
  const traffic = Array.from({ length: 12 }, async (_, i) => { while (Date.now() < end) { const at = Date.now(); const status = await open(i % 2 ? "/parent/fees" : "/accountant/cash-book", { as: i % 2 ? family : staff }).then((r) => r.status, () => 0); results.push({ at, ms: Date.now() - at, status }); } });
  await new Promise((r) => setTimeout(r, 2000));
  process.kill(before[0], "SIGKILL");
  const killed = Date.now();
  await expect.poll(() => log().filter((l) => l.event === "worker.ready").length, { timeout: 10_000 }).toBe(WORKERS + 1);
  const replaced = Date.now() - killed;
  await Promise.all(traffic);
  const failed = results.filter((r) => r.status !== 200);
  console.log(`worker replaced after ${replaced} ms; ${results.length} requests, ${failed.length} failed: ${JSON.stringify(failed.map((f) => ({ started: f.at - killed, waited: f.ms })))}`);
  expect(results.length).toBeGreaterThan(50);
  expect(failed.length).toBeLessThanOrEqual(12);
  expect(failed.filter((r) => r.at > killed + 1500)).toEqual([]);
});

test("without free database connections people are told, nothing is lost, and it recovers by itself", async () => {
  test.setTimeout(90_000);
  const attempt = `pi_${randomBytes(12).toString("hex")}`, inv = await s.invoice(1900);
  await db`insert into payment_intents (id, school_id, invoice_id, amount, gateway, status) values (${attempt}, ${s.id}, ${inv.id}, 1900, 'JazzCash', 'processing')`;
  const send = await formOf(`/accountant/collect?student=${s.studentId}`, staff, { student_id: String(s.studentId), amount: "1900", method: "cash", reference: "" });
  const lock = await db.reserve();
  try {
    await lock`begin`;
    await lock`lock table invoices in access exclusive mode`;
    const t0 = Date.now(), blocked = await Promise.all([...Array.from({ length: 40 }, () => open("/parent/fees", { as: family })), send(), send()].map(async (p) => { const r = await p; return { ms: Date.now() - t0, text: await r.text() }; }));
    // Nobody waits without end, and the database never sees more connections than the budget.
    expect(Math.max(...blocked.map((b) => b.ms))).toBeLessThan(25_000);
    expect(blocked.filter((b) => b.text.includes("BUSY")).length).toBeGreaterThan(30);
    const [c] = await lock<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where datname = current_database() and usename = 'schoolpay_app' and application_name <> 'psql'`;
    expect(c.n).toBeLessThanOrEqual(WORKERS * POOL + 10); // + the test server's own pool
  } finally { await lock`rollback`; lock.release(); }
  const t1 = Date.now();
  await expect.poll(async () => (await open("/parent/fees", { as: family })).status === 200 && (await (await open("/parent/fees", { as: family })).text()).includes(inv.no), { timeout: 15_000 }).toBe(true);
  console.log(`answers again ${Date.now() - t1} ms after the database was free`);
  expect((await s.state(inv.id)).attempts).toMatchObject([{ id: attempt, status: "processing" }]);
  expect((await s.state(inv.id)).payments).toHaveLength(0);
  // The accountant sends the same form again: now it is posted, once.
  await Promise.all([send(), send()]);
  expect((await s.state(inv.id)).payments).toHaveLength(1);
});

test("exports wait for a place while everyday pages stay quick", async () => {
  const exportsDone = Promise.all(Array.from({ length: 30 }, () => open("/accountant/fees/export", { as: staff }).then((r) => r.status)));
  const pages = await Promise.all(Array.from({ length: 10 }, async () => { const t = Date.now(), r = await open("/accountant/collect", { as: staff }); return { status: r.status, ms: Date.now() - t }; }));
  expect(pages.every((p) => p.status === 200 && p.ms < 5000)).toBe(true);
  for (const status of await exportsDone) expect([200, 503]).toContain(status);
});

test("an orderly stop finishes the answers that are under way", async () => {
  const lock = await db.reserve();
  await lock`begin`;
  await lock`lock table payments in access exclusive mode`;
  const slow = open("/parent/fees", { as: family }).then(async (r) => ({ status: r.status, text: await r.text() }));
  await new Promise((r) => setTimeout(r, 700));
  cluster.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 700));
  await lock`rollback`;
  lock.release();
  const answer = await slow;
  expect(answer.status).toBe(200);
  expect(answer.text).toContain("Invoice history");
  expect(answer.text).not.toContain("BUSY");
  await expect.poll(() => cluster.exitCode, { timeout: 26_000 }).toBe(0);
});
