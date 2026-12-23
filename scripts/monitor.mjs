// Checks SchoolPay from outside and raises alerts that don't depend on SchoolPay. Needs only Node 22: no packages, no database.
//   node scripts/monitor.mjs              one round (GitHub Actions: .github/workflows/monitor.yml)
//   node scripts/monitor.mjs --every 60   keeps going, one round every 60 seconds, for any small machine elsewhere
// Settings and the alert channels are described in docs/MONITORING.md.
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const env = process.env;
const config = {
  url: (env.APP_URL ?? "").replace(/\/$/, ""),
  name: env.MONITOR_ENV || "production",
  secret: env.MONITOR_SECRET,
  timeout: Number(env.MONITOR_TIMEOUT_MS) || 15_000,
  retryAfter: Number(env.MONITOR_RETRY_MS ?? 10_000),
  password: env.MONITOR_PASSWORD,
  webhook: env.ALERT_WEBHOOK_URL,
  github: env.GITHUB_TOKEN && env.GITHUB_REPOSITORY ? { api: env.GITHUB_API_URL || "https://api.github.com", repo: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN } : null,
  state: env.MONITOR_STATE_FILE || "monitor-state.json",
};
if (!config.url) throw new Error("Set APP_URL to the address to watch");

/** The pages families and staff depend on, with words only the finished page shows. `npm run monitor:setup` creates the school they come from. */
const DOMAIN = "monitor.schoolpay.invalid";
const JOURNEYS = [
  { key: "page-parent-fees", label: "Parent fees page", who: "parent", path: "/parent/fees", expect: ["Invoice history", "MONITOR-1"] },
  { key: "page-results", label: "Results page", who: "parent", path: "/parent/results", expect: ["Monitor Student", "Monitor Examination", "Monitor Subject"] },
  { key: "page-reconciliation", label: "Accountant reconciliation page", who: "accountant", path: "/accountant/reconciliation", expect: ["Payment reconciliation", "Import bank statement"] },
];
const BROKEN = ["Couldn’t finish that", "We couldn’t find that page", "Something went wrong", "SchoolPay is very busy"];

class Failure extends Error { constructor(message, reference) { super(message); this.reference = reference; } }

/** A tiny browser: keeps cookies and follows redirects, so an unexpected trip back to sign-in is noticed. */
function visitor() {
  const jar = new Map();
  return async function open(path, init = {}) {
    let url = new URL(path, config.url), options = init;
    for (let hop = 0; hop < 6; hop++) {
      const res = await fetch(url, { ...options, redirect: "manual", signal: AbortSignal.timeout(config.timeout), headers: { "user-agent": "SchoolPay-monitor", ...options.headers, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } });
      for (const line of res.headers.getSetCookie()) { const [, k, v] = line.match(/^([^=]+)=([^;]*)/) ?? []; if (k) jar.set(k, v); }
      const next = res.headers.get("location");
      if (!next || res.status < 300 || res.status > 399) return { status: res.status, path: url.pathname, text: await res.text(), reference: res.headers.get("x-request-id") ?? "" };
      await res.body?.cancel();
      url = new URL(next, url);
      options = {};
    }
    throw new Failure("Too many redirects");
  };
}

const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&(?:#x27|#39);/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

function assertPage(page, path, words) {
  const at = page.reference;
  if (page.status !== 200) throw new Failure(`answered ${page.status}`, at);
  if (page.path.startsWith("/login")) throw new Failure("sent back to sign-in", at);
  if (page.path !== path) throw new Failure("opened another page", at);
  const seen = text(page.text), broken = BROKEN.find((w) => seen.includes(w));
  if (broken) throw new Failure("showed an error screen", at);
  const missing = words.filter((w) => !seen.includes(w));
  if (missing.length) throw new Failure(`did not show ${missing.length} of the ${words.length} expected parts`, at);
}

/** Signs in through the real form. Next.js accepts it without JavaScript when its hidden fields are sent along. */
async function signIn(who) {
  const open = visitor(), page = await open("/login"), form = page.text.match(/<form[\s\S]*?name="password"[\s\S]*?<\/form>/)?.[0];
  if (page.status !== 200 || !form) throw new Failure(page.status === 200 ? "showed no sign-in form" : `answered ${page.status}`, page.reference);
  const body = new FormData(), decode = (v) => v.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  for (const [tag] of form.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) body.append(decode(tag.match(/ name="([^"]*)"/)?.[1] ?? ""), decode(tag.match(/ value="([^"]*)"/)?.[1] ?? ""));
  body.set("email", `${who}@${DOMAIN}`);
  body.set("password", config.password);
  const home = await open("/login", { method: "POST", body, headers: { origin: new URL(config.url).origin } });
  if (home.status !== 200 || home.path !== `/${who}`) throw new Failure(home.path.startsWith("/login") ? "did not accept the monitoring account" : `answered ${home.status}`, home.reference);
  return open;
}

/** Staying signed in between rounds keeps the monitor below the sign-in limits; the form itself is tried again every five minutes. */
const sessions = new Map();
async function session(who) {
  const kept = sessions.get(who);
  if (kept && Date.now() - kept.at < 300_000) return kept.open;
  sessions.delete(who);
  const open = await signIn(who);
  sessions.set(who, { open, at: Date.now() });
  return open;
}

/** Runs a check and, if it fails, once more a little later: one lost packet is not an outage. */
async function check(key, label, route, fn) {
  const since = new Date().toISOString();
  for (let attempt = 1; ; attempt++) {
    try { const value = await fn(); return { key, label, route, ok: true, value }; } catch (e) {
      if (attempt === 1) { await new Promise((r) => setTimeout(r, config.retryAfter)); continue; }
      const detail = e instanceof Failure ? e.message : e?.name === "TimeoutError" ? `no answer within ${config.timeout / 1000} seconds` : "could not be reached";
      return { key, label, route, ok: false, detail, since, reference: e?.reference };
    }
  }
}

/** One round. Checks that could not be made are left out, so an alert is never closed without having looked. */
async function round() {
  const look = () => check("health", "SchoolPay is down", "/api/health", async () => {
    const page = await visitor()("/api/health");
    if (page.status === 503 && page.text.includes('"timeout"')) throw new Failure("the database does not answer in time", page.reference);
    if (page.status === 503) throw new Failure("the database can't be reached", page.reference);
    if (page.status !== 200) throw new Failure(`answered ${page.status}`, page.reference);
  });
  const health = await look();
  if (!health.ok) return [health]; // everything else would only repeat it
  const results = [health];
  await Promise.all([
    config.secret && (async () => {
      const inside = await check("signals", "Internal checks", "/api/monitor", async () => {
        const res = await fetch(`${config.url}/api/monitor`, { headers: { authorization: `Bearer ${config.secret}` }, signal: AbortSignal.timeout(config.timeout) });
        if (res.status !== 200) throw new Failure(`answered ${res.status}`, res.headers.get("x-request-id"));
        return (await res.json()).checks;
      });
      results.push(inside, ...(inside.value ?? []).map((c) => ({ ...c, route: c.route ?? "-" })));
    })(),
    ...(config.password ? ["parent", "accountant"] : []).map(async (who) => {
      const entry = await check(`sign-in-${who}`, `Sign-in (${who})`, "/login", () => session(who));
      results.push(entry);
      if (!entry.ok) return;
      const pages = await Promise.all(JOURNEYS.filter((j) => j.who === who).map((j) => check(j.key, j.label, j.path, async () => assertPage(await entry.value(j.path), j.path, j.expect))));
      results.push(...pages);
      if (pages.some((p) => !p.ok)) sessions.delete(who);
    }),
  ]);
  // It may have gone down in the middle of the round: then that is the one thing to say.
  if (results.some((r) => !r.ok)) {
    const now = await look();
    if (!now.ok) return [now];
  }
  return results;
}

async function github(path, method = "GET", body) {
  const res = await fetch(`${config.github.api}/repos/${config.github.repo}${path}`, { method, headers: { authorization: `Bearer ${config.github.token}`, accept: "application/vnd.github+json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return res.json();
}
const marker = (key) => `<!-- schoolpay-monitor ${config.name} ${key} -->`;
/** Open alerts by key. On GitHub the open issues are the memory; elsewhere a small file is. */
async function openAlerts() {
  if (config.github) {
    const issues = await github("/issues?state=open&labels=monitoring&per_page=100");
    return Object.fromEntries(issues.flatMap((i) => { const m = i.body?.match(/<!-- schoolpay-monitor (\S+) (\S+) -->/); return m && m[1] === config.name ? [[m[2], { issue: i.number, since: i.body.match(/Started: (\S+)/)?.[1] ?? i.created_at }]] : []; }));
  }
  try { return JSON.parse(await readFile(config.state, "utf8")); } catch (e) { if (e.code === "ENOENT") return {}; throw e; }
}
async function notify(line) {
  if (!config.webhook) return;
  // "text" is what Slack and Teams-style hooks read, "content" is what Discord reads.
  const res = await fetch(config.webhook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: line, content: line }), signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`The alert channel answered ${res.status}`);
}

async function report(results) {
  const open = await openAlerts(), problems = [];
  for (const r of results) {
    const known = open[r.key];
    try {
      if (!r.ok && !known) {
        const since = r.since ?? new Date().toISOString(), reference = r.reference || randomUUID().slice(0, 8), title = `[${config.name}] ${r.label}: ${r.route}`;
        const entry = { since };
        if (config.github) entry.issue = (await github("/issues", "POST", { title, labels: ["monitoring"], body: `${r.label}: ${r.detail}\n\nRoute or job: \`${r.route}\`\nEnvironment: ${config.name}\nStarted: ${since}\nReference: \`${reference}\`\n\nWhat to do: docs/MONITORING.md. This closes by itself when the check passes again.\n\n${marker(r.key)}` })).number;
        await notify(`ALERT ${title}. ${r.detail}. Started ${since}. Reference ${reference}.`);
        open[r.key] = entry;
        console.log(JSON.stringify({ event: "alert.raised", key: r.key, route: r.route, detail: r.detail, reference, since }));
      } else if (r.ok && known) {
        const minutes = Math.max(0, Math.round((Date.now() - new Date(known.since).getTime()) / 60_000)), line = `Working again after about ${minutes} minutes.`;
        if (config.github) { await github(`/issues/${known.issue}/comments`, "POST", { body: line }); await github(`/issues/${known.issue}`, "PATCH", { state: "closed" }); }
        await notify(`RECOVERED [${config.name}] ${r.label}: ${r.route}. ${line}`);
        delete open[r.key];
        console.log(JSON.stringify({ event: "alert.recovered", key: r.key, route: r.route, minutes }));
      }
    } catch (e) { problems.push(`${r.key}: ${e.message}`); }
    if (!config.github) await writeFile(config.state, JSON.stringify(open));
  }
  return problems;
}

async function once() {
  const started = Date.now(), results = await round(), problems = await report(results);
  const failing = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ event: "round", at: new Date(started).toISOString(), ms: Date.now() - started, checks: results.length, failing: failing.map((r) => r.key) }));
  for (const p of problems) console.error(JSON.stringify({ event: "alert.not_delivered", problem: p }));
  return problems.length;
}

const every = Number(process.argv[process.argv.indexOf("--every") + 1]);
if (process.argv.includes("--every")) {
  if (!(every >= 1)) throw new Error("--every needs a number of seconds");
  for (;;) {
    const next = Date.now() + every * 1000;
    await once().catch((e) => console.error(JSON.stringify({ event: "round.failed", problem: e.message })));
    await new Promise((r) => setTimeout(r, Math.max(0, next - Date.now())));
  }
} else {
  // An alert that could not be delivered must not look like a quiet day: the failed run itself is then the alarm.
  process.exitCode = (await once()) ? 1 : 0;
}
