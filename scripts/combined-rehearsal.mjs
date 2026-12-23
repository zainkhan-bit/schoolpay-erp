// One rehearsal of everything together: a busy school morning, a page that breaks, the alert, the repair, and a look at the books.
//   npm run build:e2e, a database filled by scripts/load-seed.mjs, then DATABASE_URL=<owner, local> node scripts/combined-rehearsal.mjs [sessions=200]
// The cluster, the monitor and the load test are the ones used for real. Only GitHub is a stand-in. docs/CAPACITY.md.
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import postgres from "postgres";

const url = process.env.DATABASE_URL ?? "", sessions = process.argv[2] ?? "200", port = 3172, site = `http://127.0.0.1:${port}`, every = 5, password = "local-monitor-password-0001";
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error("Needs a local, disposable database");
const settings = { ...process.env, ...Object.fromEntries(readFileSync("scripts/e2e.env", "utf8").split("\n").filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^'|'$/g, "")])) };
const db = postgres(url, { max: 1, onnotice: () => {} }), sleep = (s) => new Promise((r) => setTimeout(r, s * 1000)), must = (ok, what) => { if (!ok) throw new Error(`Not as expected: ${what}`); };
const until = async (what, test, seconds) => { for (const end = Date.now() + seconds * 1000; ; await sleep(0.2)) { const v = await test(); if (v) return v; must(Date.now() < end, what); } };
const issues = [], key = (i) => i.body.match(/schoolpay-monitor rehearsal (\S+)/)[1], open = () => issues.filter((i) => i.state === "open"), children = [];
const start = (...args) => { const c = spawn("node", args[0], { stdio: ["ignore", "pipe", "ignore"], ...args[1] }); children.push(c); return c; };
const hub = createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => { raw += d; }).on("end", () => {
    const body = raw ? JSON.parse(raw) : {}, issue = issues[Number(req.url.match(/issues\/(\d+)/)?.[1]) - 1], reply = (v) => res.setHeader("content-type", "application/json").end(JSON.stringify(v));
    if (req.method === "GET") return reply(open());
    if (req.method === "PATCH") return reply(Object.assign(issue, { state: body.state, closed: Date.now() }));
    if (issue) return reply({});
    issues.push({ ...body, number: issues.length + 1, state: "open", at: Date.now() });
    reply(issues.at(-1));
  });
});
let broken = false;
try {
  await new Promise((r) => hub.listen(0, "127.0.0.1", r));
  await db.unsafe("alter role schoolpay_app login nobypassrls password 'local-tests-only'");
  execFileSync("npx", ["tsx", "scripts/monitor-setup.ts"], { env: { ...process.env, DATABASE_URL: url, DB_SCHEMA: "", MONITOR_PASSWORD: password }, stdio: "ignore" });
  await db`insert into job_runs (job, finished_at, ok) select j, now(), true from unnest(array['payments','notifications','subscriptions','uploads']) j`;
  await db`delete from app_errors`;
  start(["scripts/start-cluster.mjs"], { env: { ...settings, DATABASE_URL: url.replace(/\/\/[^@]+@/, "//schoolpay_app:local-tests-only@"), PORT: String(port), HOSTNAME: "127.0.0.1", NODE_ENV: "production", WEB_CONCURRENCY: "3" } });
  await until("the site starts", () => fetch(`${site}/api/health`).then((r) => r.ok, () => false), 30);
  let rounds = "";
  start(["scripts/monitor.mjs", "--every", String(every)], { env: { NODE_ENV: "production", PATH: process.env.PATH, APP_URL: site, MONITOR_ENV: "rehearsal", MONITOR_SECRET: settings.MONITOR_SECRET, MONITOR_PASSWORD: password, GITHUB_TOKEN: "stand-in", GITHUB_REPOSITORY: "example/schoolpay", GITHUB_API_URL: `http://127.0.0.1:${hub.address().port}` } }).stdout.on("data", (d) => { rounds += d; });
  await until("a first round of checks", () => rounds.includes('"event":"round"'), 60);
  console.log("before:", rounds.trim().split("\n").filter((l) => l.includes('"round"')).at(-1));
  must(!open().length, `no alert before the test: ${open().map(key)}`);

  let result = "";
  const load = start(["scripts/load-test.mjs", "mixed", sessions, "75", "3"], { env: { ...process.env, DATABASE_URL: url, LOAD_URL: site, CRON_SECRET: settings.CRON_SECRET, LOAD_STOP_AT: "0.5" } }), ended = new Promise((r) => load.once("exit", r));
  load.stdout.on("data", (d) => { result += d; });
  await sleep(20);
  await db`alter table homework_submissions rename column homework_id to homework_gone`;
  broken = true;
  const since = Date.now(), alert = await until("the alert for the results page", () => issues.find((i) => key(i) === "page-results"), 60);
  console.log(`alert after ${((alert.at - since) / 1000).toFixed(1)} s: ${alert.title}; health check ${(await fetch(`${site}/api/health`)).status}`);
  // It stays broken for a while: more rounds must not make more alerts.
  await sleep(12);
  await db`alter table homework_submissions rename column homework_gone to homework_id`;
  broken = false;
  const repaired = Date.now();
  await until("the recovery notice", () => alert.state === "closed", 60);
  console.log(`recovery reported ${((alert.closed - repaired) / 1000).toFixed(1)} s after the repair; the page was broken for ${((repaired - since) / 1000).toFixed(1)} s`);
  await ended;
  const r = JSON.parse(result.trim());
  console.log("load:", JSON.stringify(r));
  // The timeline next to the student list reads the same column, so that page breaks too. Nothing else may.
  must(Object.keys(r.problems).every((p) => /^(parent results|student list):/.test(p)) && !r.wrong.length && r.registers_checked && r.payments_checked, "only pages that read the broken column failed, and every register and payment is right");
  must(issues.filter((i) => key(i) === "page-results").length === 1, "one alert for one problem");
  const [books] = await db`select (select count(*)::int from invoices i join schools s on s.id = i.school_id where s.slug like 'load-%' and i.paid <> (select coalesce(sum(p.amount), 0) from payments p where p.invoice_id = i.id and p.status = 'completed')) as wrong_invoices,
    (select count(*)::int from (select 1 from payments group by receipt_no, school_id having count(*) > 1) x) as repeated_receipts, (select count(*)::int from payments p join students s on s.id = p.student_id where s.school_id <> p.school_id) as other_school`;
  must(!books.wrong_invoices && !books.repeated_receipts && !books.other_school, JSON.stringify(books));
  console.log("books:", JSON.stringify(books), "alerts:", issues.map((i) => `${key(i)} ${i.state}`).join(", "));
} finally {
  if (broken) await db`alter table homework_submissions rename column homework_gone to homework_id`;
  for (const c of children) c.kill();
  hub.close();
  await db.end();
}
