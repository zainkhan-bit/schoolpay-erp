// Measures how many people a staging copy of SchoolPay can serve. Never point it at production: it writes attendance and payments.
//   npm run build:e2e, a database filled by scripts/load-seed.mjs, the app started with scripts/start-cluster.mjs, then
//   DATABASE_URL=<owner, local> node scripts/load-test.mjs <attendance|fees|results|mixed> [sessions=50] [seconds=20] [seconds between clicks=3] [everyone arrives within, seconds=10]
// Every session is a person of their own who reads a page, waits a moment and does the next thing. Method and results: docs/CAPACITY.md.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";

const [scenario = "mixed", ...rest] = process.argv.slice(2), sessions = Number(rest[0] ?? 50), seconds = Number(rest[1] ?? 20), think = Number(rest[2] ?? 3), arrive = Number(rest[3] ?? 10);
const base = process.env.LOAD_URL ?? "http://127.0.0.1:3200", url = process.env.DATABASE_URL ?? "";
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url) || !/^http:\/\/(localhost|127\.0\.0\.1)/.test(base)) throw new Error("The load test only runs against a local, disposable copy");
// Decided before the runs: a run passes when all of these hold.
const LIMITS = { readP95: 2000, writeP95: 3000, errorRate: 0.01, connectionShare: 0.8 };
const STOP_AT_ERRORS = Number(process.env.LOAD_STOP_AT) || 0.1;
const sql = postgres(url, { max: 4, onnotice: () => {}, types: { numeric: { to: 1700, from: [1700], serialize: String, parse: Number }, bigint: { to: 20, from: [20], serialize: String, parse: Number } } });
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
const manifest = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8")).node;
const saveRegister = Object.keys(manifest).find((id) => JSON.stringify(manifest[id]).includes('"exportedName":"saveRegister"') || manifest[id].exportedName === "saveRegister");

const MIX = {
  attendance: { teacher: 0.7, parent_attendance: 0.2, admin: 0.1 },
  fees: { parent_fees: 0.75, cashier: 0.2, office: 0.05 },
  results: { parent_results: 0.85, gradebook: 0.15 },
  mixed: { teacher: 0.35, parent_fees: 0.25, parent_results: 0.1, cashier: 0.15, admin: 0.1, exporter: 0.05 },
}[scenario];
if (!MIX) throw new Error(`Unknown scenario ${scenario}`);

// Two runs side by side (a spike on top of a normal day) must not sign each other's people out.
const LABEL = `load-test ${process.pid}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const people = async (role) => sql`select u.id, u.school_id from users u join schools s on s.id = u.school_id where s.slug like 'load-%' and u.role = ${role}::user_role order by random()`;
const [teachers, parents, accountants, admins, roll] = await Promise.all([
  sql`select u.id, u.school_id, a.section_id from teacher_assignments a join employees e on e.id = a.employee_id join users u on u.id = e.user_id join schools s on s.id = a.school_id where s.slug like 'load-%' order by random()`,
  people("parent"), people("accountant"), people("school_admin"),
  sql`select section_id, array_agg(id) as ids from students where school_id in (select id from schools where slug like 'load-%') group by 1`,
]);
const pupils = new Map(roll.map((r) => [r.section_id, r.ids]));
// Each cashier session takes its own families, so the expected balances are known afterwards.
const due = await sql`select i.id, i.student_id, i.school_id, s.guardian_id, (i.amount - i.discount + i.fine - i.paid) as balance from invoices i join students s on s.id = i.student_id join schools c on c.id = i.school_id where c.slug like 'load-%' and i.status = 'unpaid' and i.amount - i.paid >= 1000 order by random()`;
// Every run starts with a new morning.
await sql`delete from attendance where on_date = ${today} and school_id in (select id from schools where slug like 'load-%')`;
const signIn = async (userId) => {
  const token = randomBytes(32).toString("base64url");
  await sql`insert into sessions (id, user_id, user_agent, expires_at) values (${createHash("sha256").update(token).digest("hex")}, ${userId}, ${LABEL}, now() + interval '1 hour')`;
  return `sp_session=${token}`;
};

const samples = [], problems = new Map();
let stop = false, busy = 0;
async function call(kind, name, cookie, path, init = {}, good = () => true) {
  const at = performance.now();
  let ok = false, text = "", status = 0;
  try {
    const res = await fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(30_000), ...init, headers: { cookie, ...init.headers } });
    status = res.status;
    text = res.headers.get("location") ?? await res.text();
    if (text.includes('"BUSY"') || status === 503) busy++; else ok = good(text, status);
  } catch (e) { status = e.name; }
  samples.push({ kind, name, at, ms: performance.now() - at, ok });
  if (!ok) { const k = `${name}: ${status}`; problems.set(k, (problems.get(k) ?? 0) + 1); }
  return ok ? text : null;
}
const shows = (...words) => (text, status) => status === 200 && words.every((w) => text.includes(w));
const read = (name, cookie, path, ...words) => call("read", name, cookie, path, {}, shows(...words));
const decode = (v) => v.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

const registers = new Map(), taken = new Set(), paid = [];
/** What each kind of person does in one round. `n` is the session's number, so two sessions never own the same register. */
const STORIES = {
  async teacher(me, n, step) {
    await read("register", me.cookie, "/teacher/attendance", "Student register");
    await step();
    // The register is taken once a morning; after that this person only looks at it.
    if (n >= teachers.length || taken.has(me.section_id)) return void await read("teacher home", me.cookie, "/teacher", "Load School");
    const body = new FormData(), wanted = {};
    for (const id of pupils.get(me.section_id)) body.set(`_1_s_${id}`, (wanted[id] = Math.random() < 0.08 ? "absent" : "present"));
    body.set("0", JSON.stringify([me.section_id, today, "$undefined", "$K1"]));
    taken.add(me.section_id);
    if (await call("write", "save attendance", me.cookie, "/teacher/attendance", { method: "POST", body, headers: { "next-action": saveRegister, accept: "text/x-component", origin: base } }, (t, s) => s === 200 && t.includes('"ok":"'))) registers.set(me.section_id, wanted);
    else registers.delete(me.section_id);
    await step();
    await read("teacher home", me.cookie, "/teacher", "Load School");
  },
  async cashier(me, n, step) {
    const i = due.findIndex((d) => d.school_id === me.school_id);
    if (i < 0) return;
    const [bill] = due.splice(i, 1);
    const path = `/accountant/collect?family=${bill.guardian_id}&student=${bill.student_id}`, html = await read("collect page", me.cookie, path, "Record payment");
    const form = html?.match(/<form[^>]*>(?:(?!<\/form>)[\s\S])*name="idempotency_key"[\s\S]*?<\/form>/)?.[0];
    if (!form) return;
    await step();
    const fields = [...form.matchAll(/<input[^>]*type="hidden"[^>]*>/g)].map(([t]) => [decode(t.match(/ name="([^"]*)"/)[1]), decode(t.match(/ value="([^"]*)"/)?.[1] ?? "")]);
    const send = () => { const body = new FormData(); for (const [k, v] of fields) body.set(k, v); for (const [k, v] of Object.entries({ student_id: bill.student_id, amount: 1000, method: "cash", reference: "" })) body.set(k, String(v)); return call("write", "take payment", me.cookie, path, { method: "POST", body, headers: { origin: base } }, (t, s) => s === 303 && t.includes("/receipts/")); };
    // One in five presses twice.
    const answers = await Promise.all(Math.random() < 0.2 ? [send(), send()] : [send()]);
    paid.push({ invoice: bill.id, before: bill.balance, sure: answers.some(Boolean) });
    const receipt = answers.find(Boolean);
    await step();
    if (receipt) await read("receipt", me.cookie, new URL(receipt, base).pathname, "RCPT-");
  },
  async parent_fees(me, _, step) { await read("parent home", me.cookie, "/parent", "Load Student"); await step(); await read("parent fees", me.cookie, "/parent/fees", "Invoice history", "LOAD-"); },
  async parent_results(me, _, step) { await read("parent results", me.cookie, "/parent/results", "Load Examination", "Subject 6"); await step(); await read("parent home", me.cookie, "/parent", "Load Student"); },
  async parent_attendance(me, _, step) { await read("parent attendance", me.cookie, "/parent/attendance", "Load Student"); await step(); await read("parent home", me.cookie, "/parent", "Load Student"); },
  async gradebook(me) { await read("gradebook", me.cookie, "/teacher/gradebook", "Load Examination"); },
  async admin(me, _, step) { await read("admin home", me.cookie, "/admin", "Load School"); await step(); await read("student list", me.cookie, "/admin/students", "Load Student"); },
  async office(me, _, step) { await read("invoice list", me.cookie, "/accountant/invoices", "Receivables queue"); await step(); await read("reconciliation", me.cookie, "/accountant/reconciliation", "Payment reconciliation"); },
  async exporter(me) { await call("export", "student export", me.cookie, "/admin/students/export", {}, (t, s) => s === 200 && t.includes("L-1")); },
};
const WHO = { teacher: teachers, gradebook: teachers, cashier: accountants, office: accountants, admin: admins, exporter: admins, parent_fees: parents, parent_results: parents, parent_attendance: parents };

const roles = Object.entries(MIX).flatMap(([kind, share]) => Array(Math.round(share * sessions)).fill(kind)).slice(0, sessions), numbers = {};
const crowd = await Promise.all(roles.map(async (kind) => { const n = (numbers[kind] = (numbers[kind] ?? -1) + 1), who = WHO[kind][n % WHO[kind].length]; return { kind, n, me: { ...who, cookie: await signIn(who.id) } }; }));

const cpu = () => { const v = readFileSync("/proc/stat", "utf8").split("\n")[0].trim().split(/\s+/).slice(1).map(Number); return { idle: v[3] + v[4], all: v.reduce((a, b) => a + b, 0) }; };
const [{ max: most }] = await sql`select current_setting('max_connections')::int - current_setting('superuser_reserved_connections')::int as max`;
const started = performance.now(), end = started + seconds * 1000, ramp = Math.min(arrive, seconds / 2) * 1000, cpu0 = cpu(), watched = { connections: 0, active: 0, waiting: 0 };
const watcher = (async () => {
  while (!stop && performance.now() < end) {
    const [r] = await sql`select count(*) filter (where backend_type = 'client backend')::int as n, count(*) filter (where state = 'active')::int as active, count(*) filter (where wait_event_type = 'Lock')::int as locks from pg_stat_activity`;
    watched.connections = Math.max(watched.connections, r.n); watched.active = Math.max(watched.active, r.active); watched.waiting = Math.max(watched.waiting, r.locks);
    const last = samples.slice(-200), bad = last.filter((s) => !s.ok).length;
    if (last.length === 200 && bad / 200 > STOP_AT_ERRORS) { stop = true; console.error("Stopped early: more than 10% of the last 200 requests failed"); }
    await sleep(500);
  }
})();
const jobs = scenario === "mixed" && process.env.CRON_SECRET ? (async () => {
  for (let i = 0; !stop && performance.now() < end; i++) { await Promise.all(["payments", "notifications"].map((j) => call("job", `job ${j}`, "", `/api/cron/${j}`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }, (_, s) => s === 200))); await sleep(5000); }
})() : null;
await Promise.all(crowd.map(async ({ kind, n, me }) => {
  await sleep(Math.random() * ramp);
  const step = () => sleep(think * 1000 * (0.5 + Math.random()));
  while (!stop && performance.now() < end) { await STORIES[kind](me, n, step); if (performance.now() < end) await step(); }
}));
const lasted = (performance.now() - started) / 1000, cpu1 = cpu();
stop = true;
await Promise.all([watcher, jobs]);

// ── Is everything that was promised really there, once? ──
const wrong = [];
for (const [section, wanted] of registers) {
  const rows = await sql`select student_id, status from attendance where on_date = ${today} and student_id in ${sql(Object.keys(wanted).map(Number))}`;
  if (rows.length !== Object.keys(wanted).length || rows.some((r) => wanted[r.student_id] !== r.status)) wrong.push(`register of section ${section}`);
}
if (paid.length) {
  const rows = new Map((await sql`select i.id, i.paid, i.amount - i.discount + i.fine - i.paid as balance, (select coalesce(sum(amount), 0) from payments p where p.invoice_id = i.id and p.status = 'completed') as posted, (select count(*)::int from payments p where p.invoice_id = i.id and p.received_at > now() - make_interval(secs => ${lasted + 60})) as fresh from invoices i where i.id in ${sql(paid.map((p) => p.invoice))}`).map((r) => [r.id, r]));
  for (const p of paid) { const r = rows.get(p.invoice); if (r.paid !== r.posted || r.fresh > 1 || (p.sure && r.balance !== p.before - 1000)) wrong.push(`invoice ${p.invoice}`); }
}
const [ledger] = await sql`select (select count(*)::int from (select student_id, on_date from attendance where on_date = ${today} group by 1, 2 having count(*) > 1) x) as double_marks,
  (select count(*)::int from (select ref_id from cash_book where ref_type = 'payment' group by 1 having count(*) > 1) x) as double_entries,
  (select count(*)::int from notification_deliveries where status in ('queued','sending')) as backlog`;
if (ledger.double_marks || ledger.double_entries) wrong.push("double entries");
await sql`delete from sessions where user_agent = ${LABEL}`;
const [size] = await sql`select (select count(*)::int from students where status = 'active') as students, (select count(*)::int from schools) as schools`;
await sql.end();

const at = (list, share) => Math.round(list.length ? list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.ceil(list.length * share) - 1)] : 0);
const times = (kind) => { const l = samples.filter((s) => s.kind === kind).map((s) => s.ms); return { count: l.length, p50: at(l, 0.5), p95: at(l, 0.95), max: at(l, 1) }; };
const failed = samples.filter((s) => !s.ok).length, reads = times("read"), writes = times("write"), rate = failed / samples.length;
const pages = Object.fromEntries([...new Set(samples.map((s) => s.name))].map((n) => { const l = samples.filter((s) => s.name === n).map((s) => s.ms); return [n, `${l.length} × p50 ${at(l, 0.5)} p95 ${at(l, 0.95)}`]; }));
// LOAD_TIMELINE=1: the slowest twentieth of the reads that began in each second, to see how a spike comes and goes.
const timeline = Object.entries(Object.groupBy(samples.filter((s) => s.kind === "read"), (s) => Math.floor((s.at - started) / 1000))).map(([t, l]) => `${t}s ${at(l.map((s) => s.ms), 0.95)}`).join(", ");
const passed = !wrong.length && reads.p95 <= LIMITS.readP95 && writes.p95 <= LIMITS.writeP95 && rate < LIMITS.errorRate && watched.connections < most * LIMITS.connectionShare;
console.log(JSON.stringify({ scenario, enrolled_students: size.students, schools: size.schools, concurrent_sessions: sessions, seconds_between_clicks: think, arrival_seconds: ramp / 1000, seconds: Math.round(lasted), requests_per_second: Math.round(samples.length / lasted), reads, writes, exports: times("export"), error_rate: Number(rate.toFixed(4)), busy, connections: `${watched.connections} of ${most}`, active_queries: watched.active, lock_waits: watched.waiting, cpu_percent: Math.round(100 * (1 - (cpu1.idle - cpu0.idle) / (cpu1.all - cpu0.all))), backlog: ledger.backlog, registers_checked: registers.size, payments_checked: paid.length, wrong, problems: Object.fromEntries(problems), ...(process.env.LOAD_PAGES ? { pages } : {}), ...(process.env.LOAD_TIMELINE ? { timeline } : {}), passed }));
process.exitCode = wrong.length ? 2 : passed ? 0 : 1;
