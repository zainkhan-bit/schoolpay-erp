/**
 * The outside monitor against real failures: the app runs as its own process behind a database connection that can be frozen,
 * and alerts go to a stand-in for GitHub and a chat channel. The monitor script is the one that runs in production.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { connect, createServer as createTcp, type AddressInfo, type Socket } from "node:net";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { signIn } from "./helpers";

test.describe.configure({ mode: "serial" });
type Issue = { number: number; title: string; body: string; state: string; comments: string[]; at: number; closedAt?: number };
const PASSWORD = "local-monitor-password-0001", EVERY = 2;
const issues: Issue[] = [], chat: string[] = [], sockets = new Set<Socket>();
let gitHub: Server, proxy: ReturnType<typeof createTcp>, app: ChildProcess | undefined, monitor: ChildProcess, frozen = false, appUrl = "", output = "", port = 0;
// The alerts under test change shared tables, so this file has a database of its own.
const name = `schoolpay_monitor_${new URL(process.env.E2E_BASE_URL ?? "http://x:1").port}`;
const at = (url: string, change: (u: URL) => void) => { const u = new URL(url); change(u); return u.href; };
let server: postgres.Sql, db: postgres.Sql;
const listen = (s: { listen: (p: number, h: string, cb: () => void) => unknown; address: () => unknown }) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port)));

async function start() {
  app = spawn("node", [".next/standalone/server.js"], { env: { ...process.env, DATABASE_URL: at(process.env.APP_DATABASE_URL!, (u) => { u.pathname = `/${name}`; u.port = String((proxy.address() as AddressInfo).port); }), PORT: String(port), HOSTNAME: "127.0.0.1", NODE_ENV: "production" }, stdio: ["ignore", "ignore", "pipe"] });
  app.stderr!.on("data", (d) => { output += d; });
  await expect.poll(() => fetch(`${appUrl}/api/health`).then((r) => r.status, () => 0), { timeout: 20_000 }).toBe(200);
}
const open = () => issues.filter((i) => i.state === "open");
const key = (i: Issue) => i.body.match(/schoolpay-monitor rehearsal (\S+)/)![1];
/** Waits for the alert, then lets the failure go on for a while: it has to stay one alert. */
async function detected(want: string, since: number) {
  await expect.poll(() => open().map(key), { timeout: 40_000 }).toContain(want);
  const issue = open().find((i) => key(i) === want)!, seconds = (issue.at - since) / 1000;
  await new Promise((r) => setTimeout(r, EVERY * 2500));
  expect(issues.filter((i) => key(i) === want && i.at >= since)).toHaveLength(1);
  console.log(`detected ${want} after ${seconds.toFixed(1)} s with a round every ${EVERY} s`);
  return issue;
}
const recovered = async (i: Issue) => { await expect.poll(() => i.state, { timeout: 40_000 }).toBe("closed"); expect(i.comments.join()).toContain("Working again"); };

test.beforeAll(async () => {
  test.setTimeout(90_000);
  server = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  await server.unsafe(`drop database if exists ${name} with (force)`);
  await server.unsafe(`create database ${name}`);
  const url = at(process.env.DATABASE_URL!, (u) => { u.pathname = `/${name}`; }), run = (script: string, ...args: string[]) => promisify(execFile)("npx", ["tsx", script, ...args], { env: { ...process.env, DATABASE_URL: url, DB_SCHEMA: "", MONITOR_PASSWORD: PASSWORD } });
  await run("scripts/db.ts", "migrate");
  await run("scripts/db.ts", "seed");
  await run("scripts/monitor-setup.ts");
  await run("scripts/monitor-setup.ts"); // again: it repairs, it doesn't add
  db = postgres(url, { max: 1, onnotice: () => {} });
  expect(await db`select count(*)::int as n from students s join schools c on c.id = s.school_id where c.slug = 'schoolpay-monitoring'`).toMatchObject([{ n: 1 }]);
  // A quiet, healthy service: every job ran just now, nothing waits.
  await db`insert into job_runs (job, finished_at, ok) select j, now(), true from unnest(array['payments','notifications','subscriptions','uploads']) j`;
  await db`update notification_deliveries set status = 'skipped' where status = 'queued'`;
  await db`update payment_intents set next_check_at = null`;

  proxy = createTcp((from) => {
    const to = connect(Number(new URL(url).port), new URL(url).hostname);
    for (const [a, b] of [[from, to], [to, from]] as const) { sockets.add(a); a.on("data", (d) => { if (!frozen) b.write(d); }); a.on("error", () => b.destroy()); a.on("close", () => { sockets.delete(a); b.destroy(); }); }
  });
  await listen(proxy);
  gitHub = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; }).on("end", () => {
      const body = raw ? JSON.parse(raw) : {}, n = Number(req.url!.match(/issues\/(\d+)/)?.[1]);
      const reply = (v: unknown) => res.setHeader("content-type", "application/json").end(JSON.stringify(v));
      if (req.url === "/chat") { chat.push(body.text); return reply({}); }
      if (req.method === "GET") return reply(open());
      if (req.method === "PATCH") { const i = issues[n - 1]; i.state = body.state; i.closedAt = Date.now(); return reply(i); }
      if (n) { issues[n - 1].comments.push(body.body); return reply({}); }
      const issue = { ...body, number: issues.length + 1, state: "open", comments: [], at: Date.now() };
      issues.push(issue);
      reply(issue);
    });
  });
  const hub = `http://127.0.0.1:${await listen(gitHub)}`;
  const probe = createTcp(); port = await listen(probe); await new Promise((r) => probe.close(r));
  appUrl = `http://localhost:${port}`;
  await start();
  monitor = spawn("node", ["scripts/monitor.mjs", "--every", String(EVERY)], { env: { NODE_ENV: "production", PATH: process.env.PATH, APP_URL: appUrl, MONITOR_ENV: "rehearsal", MONITOR_SECRET: process.env.MONITOR_SECRET, MONITOR_PASSWORD: PASSWORD, MONITOR_RETRY_MS: "500", GITHUB_TOKEN: "stand-in", GITHUB_REPOSITORY: "example/schoolpay", GITHUB_API_URL: hub, ALERT_WEBHOOK_URL: `${hub}/chat` }, stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [monitor.stdout!, monitor.stderr!]) s.on("data", (d) => { output += d; });
});
test.afterAll(async () => {
  monitor?.kill();
  app?.kill();
  for (const s of sockets) s.destroy();
  proxy?.close();
  gitHub?.close();
  await db?.end();
  await new Promise((r) => setTimeout(r, 300));
  await server?.unsafe(`drop database if exists ${name} with (force)`);
  await server?.end();
});

test("a healthy service raises nothing, and the public answer gives nothing away", async () => {
  await expect.poll(() => (output.match(/"event":"round"/g) ?? []).length, { timeout: 30_000 }).toBeGreaterThan(1);
  const last = output.trim().split("\n").filter((l) => l.includes('"round"')).at(-1)!;
  expect(JSON.parse(last)).toMatchObject({ failing: [] });
  expect(JSON.parse(last).checks).toBeGreaterThan(14);
  expect(issues).toEqual([]);
  const health = await fetch(`${appUrl}/api/health`);
  expect(await health.json()).toEqual({ status: "ok", db: "ok", jobs: "ok" });
  expect(health.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  expect((await fetch(`${appUrl}/api/monitor`)).status).toBe(401);
  expect((await fetch(`${appUrl}/api/monitor`, { headers: { authorization: "Bearer undefined" } })).status).toBe(401);
});

test("signing in works before the page's JavaScript, and never through the address bar", async ({ browser }) => {
  const page = await (await browser.newContext({ baseURL: appUrl, javaScriptEnabled: false })).newPage();
  const seen: string[] = [];
  page.on("request", (r) => { seen.push(r.url()); });
  await page.goto("/login");
  await page.fill("#email", "parent@monitor.schoolpay.invalid");
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL(/\/parent$/);
  expect(seen.join()).not.toContain(PASSWORD);
  await page.close();
});

test("a full outage raises one alert, and its end is reported", async () => {
  test.setTimeout(90_000);
  const since = Date.now();
  app!.kill("SIGKILL");
  const issue = await detected("health", since);
  expect(issue.title).toBe("[rehearsal] SchoolPay is down: /api/health");
  expect(issue.body).toMatch(/could not be reached[\s\S]*Environment: rehearsal[\s\S]*Started: \d{4}-[\s\S]*Reference: `[\w-]+`/);
  expect(open()).toHaveLength(1);
  await start();
  await recovered(issue);
  expect(chat).toHaveLength(2);
  expect(chat[1]).toMatch(/^RECOVERED \[rehearsal\] SchoolPay is down/);
});

test("a database that stops answering is a timeout, not a hanging health check", async () => {
  test.setTimeout(90_000);
  const since = Date.now();
  frozen = true;
  const t0 = Date.now(), res = await fetch(`${appUrl}/api/health`);
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ status: "down", db: "timeout" });
  expect(Date.now() - t0).toBeLessThan(5000);
  const issue = await detected("health", since);
  expect(issue.body).toContain("the database does not answer in time");
  // The network is back; connections that lost data are gone, as after a real interruption.
  frozen = false;
  for (const s of sockets) s.destroy();
  await recovered(issue);
});

test("one broken page is found while the health check stays green", async ({ browser }) => {
  test.setTimeout(90_000);
  const since = Date.now();
  await db`alter table exam_marks rename column remarks to remarks_gone`;
  const issue = await detected("page-results", since);
  expect(issue.title).toBe("[rehearsal] Results page: /parent/results");
  expect((await fetch(`${appUrl}/api/health`)).status).toBe(200);
  expect(open().map(key)).not.toContain("page-parent-fees");
  // The person sees a reference, and the operators find the same one with the route, and nothing about the person.
  const page = await (await browser.newContext({ baseURL: appUrl })).newPage();
  await signIn(page, "parent@monitor.schoolpay.invalid", PASSWORD);
  await page.goto("/parent/results");
  const reference = (await page.getByText(/Reference/).innerText()).match(/Reference (\S+?)\./)![1];
  await expect.poll(async () => (await db`select route, name, code from app_errors where digest = ${reference}`)[0]).toMatchObject({ route: expect.stringContaining("/parent/results"), name: "PostgresError", code: "42703" });
  await page.close();
  const kept = JSON.stringify(await db`select * from app_errors`) + output;
  for (const secret of ["Monitor Student", "Monitor Parent", PASSWORD, "parent@monitor", "sp_session"]) expect(kept).not.toContain(secret);
  await db`alter table exam_marks rename column remarks_gone to remarks`;
  await recovered(issue);
  await db`delete from app_errors`;
});

test("a scheduled job that stops is noticed, and so is its return", async () => {
  test.setTimeout(90_000);
  const since = Date.now();
  await db`update job_runs set started_at = now() - interval '31 minutes', finished_at = now() - interval '31 minutes' where job = 'payments'`;
  const issue = await detected("job-payments", since);
  expect(issue.title).toBe("[rehearsal] Payment rechecks: /api/cron/payments");
  expect(await (await fetch(`${appUrl}/api/health`)).json()).toEqual({ status: "ok", db: "ok", jobs: "late" });
  expect((await fetch(`${appUrl}/api/cron/payments`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } })).status).toBe(200);
  await recovered(issue);
  // The error rate looks back 15 minutes, over the failures this file caused, so that alert may still be open.
  await expect.poll(() => open().map(key).filter((k) => k !== "errors"), { timeout: 20_000 }).toEqual([]);
});
