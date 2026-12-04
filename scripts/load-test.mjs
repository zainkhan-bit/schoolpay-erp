// Load test: signs in demo users by creating sessions directly in the database, then hammers
// each workspace's busiest pages with autocannon. Usage: node scripts/load-test.mjs [baseUrl] [connections] [seconds]
import { createHash, randomBytes } from "node:crypto";
import autocannon from "autocannon";
import postgres from "postgres";

const base = process.argv[2] ?? "http://localhost:3200";
const connections = Number(process.argv[3] ?? 50);
const duration = Number(process.argv[4] ?? 10);
const sql = postgres(process.env.DATABASE_URL ?? "postgres://schoolpay:schoolpay@localhost/schoolpay", { onnotice: () => {} });
if (process.env.DB_SCHEMA) await sql`select set_config('search_path', ${process.env.DB_SCHEMA + ",public"}, false)`;

const PAGES = {
  "admin@cedar.edu.pk": ["/admin", "/admin/students", "/admin/fees", "/admin/attendance", "/admin/timetable", "/admin/exams", "/admin/reports"],
  "accounts@cedar.edu.pk": ["/accountant", "/accountant/invoices", "/accountant/cash-book", "/accountant/collect"],
  "teacher@cedar.edu.pk": ["/teacher", "/teacher/attendance", "/teacher/gradebook"],
  "parent@cedar.edu.pk": ["/parent", "/parent/fees", "/parent/attendance", "/parent/results"],
  "student@cedar.edu.pk": ["/student", "/student/timetable", "/student/homework"],
};

const requests = [];
const tokens = [];
for (const [email, pages] of Object.entries(PAGES)) {
  const token = randomBytes(32).toString("base64url");
  const [u] = await sql`select id from users where email = ${email}`;
  await sql`insert into sessions (id, user_id, user_agent, expires_at) values (${createHash("sha256").update(token).digest("hex")}, ${u.id}, 'load-test', now() + interval '1 hour')`;
  tokens.push(token);
  for (const path of pages) requests.push({ method: "GET", path, headers: { cookie: `sp_session=${token}` } });
}

const result = await autocannon({ url: base, connections, duration, requests, timeout: 30 });
const ok = result["2xx"];
console.log(JSON.stringify({
  pages: requests.length, connections, seconds: duration,
  requests: result.requests.total, rps: Math.round(result.requests.average),
  latency_ms: { avg: result.latency.average, p50: result.latency.p50, p90: result.latency.p90, p99: result.latency.p99, max: result.latency.max },
  ok, non2xx: result.non2xx, errors: result.errors, timeouts: result.timeouts,
}, null, 1));
await sql`delete from sessions where user_agent = 'load-test'`;
await sql.end();
