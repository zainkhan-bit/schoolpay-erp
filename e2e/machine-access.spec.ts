/**
 * What runs outside the website: the scheduler in the database and the workflows on GitHub. They bring no stored secret, so this file checks
 * that the right ones get in, that nobody else does, and that each reaches only its own door. The scripts are the ones used in production;
 * GitHub's signature comes from a stand-in, and the website itself has no scanner here, as on Vercel.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

test.describe.configure({ mode: "serial" });
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 }), b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
const statement = (file: string, change: object = {}) => {
  const now = Math.floor(Date.now() / 1000), ref = "refs/heads/main", workflow = `zainkhan-bit/schoolpay-erp/.github/workflows/${file}@${ref}`;
  const text = `${b64({ alg: "RS256", kid: "test" })}.${b64({ iss: "https://token.actions.githubusercontent.com", aud: "schoolpay", exp: now + 300, nbf: now - 10, repository: "zainkhan-bit/schoolpay-erp", repository_id: "1480226720", ref, event_name: "schedule", workflow_ref: workflow, job_workflow_ref: workflow, ...change })}`;
  return `${text}.${sign("RSA-SHA256", Buffer.from(text), pair.privateKey).toString("base64url")}`;
};
const name = `schoolpay_machine_${new URL(process.env.E2E_BASE_URL ?? "http://x:1").port}`, withName = (url: string) => { const u = new URL(url); u.pathname = `/${name}`; return u.href; };
let hub: Server, hubUrl = "", app: ChildProcess, site = "", server: postgres.Sql, db: postgres.Sql;
const free = async () => { const s = createServer(); await new Promise<void>((r) => s.listen(0, "127.0.0.1", r)); const { port } = s.address() as AddressInfo; await new Promise((r) => s.close(r)); return port; };
/** Runs a script the way the workflow does. */
const inWorkflow = (file: string, command: string[], env: Record<string, string> = {}) =>
  promisify(execFile)(command[0], command.slice(1), { env: { PATH: process.env.PATH!, NODE_ENV: "production", APP_URL: site, ACTIONS_ID_TOKEN_REQUEST_URL: `${hubUrl}/token?file=${file}`, ACTIONS_ID_TOKEN_REQUEST_TOKEN: "x", ...env } });
const scan = (port = process.env.CLAMD_PORT!) => inWorkflow("scan-uploads.yml", ["npx", "tsx", "scripts/scan-worker.ts"], { SCAN_SITE: site, CLAMD_HOST: "127.0.0.1", CLAMD_PORT: port, CLAMD_TIMEOUT_MS: "800" });
const call = (path: string, token: string, init: RequestInit = {}) => fetch(site + path, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } });
const step = (token: string, body: object) => call("/api/scan", token, { method: "POST", body: JSON.stringify(body) });

test.beforeAll(async () => {
  test.setTimeout(90_000);
  server = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  await server.unsafe(`drop database if exists ${name} with (force)`);
  await server.unsafe(`create database ${name}`);
  const run = (script: string, ...args: string[]) => promisify(execFile)("npx", ["tsx", script, ...args], { env: { ...process.env, DATABASE_URL: withName(process.env.DATABASE_URL!), DB_SCHEMA: "", MONITOR_PASSWORD: undefined } });
  await run("scripts/db.ts", "migrate");
  await run("scripts/db.ts", "seed");
  await run("scripts/monitor-setup.ts");
  db = postgres(withName(process.env.DATABASE_URL!), { max: 1, onnotice: () => {} });
  hub = createServer((req, res) => {
    const url = new URL(req.url!, "http://x"), json = (v: unknown) => res.setHeader("content-type", "application/json").end(JSON.stringify(v));
    if (url.pathname === "/keys") return json({ keys: [{ ...pair.publicKey.export({ format: "jwk" }), kid: "test" }] });
    return json({ value: statement(url.searchParams.get("file")!) });
  });
  await new Promise<void>((r) => hub.listen(0, "127.0.0.1", r));
  hubUrl = `http://127.0.0.1:${(hub.address() as AddressInfo).port}`;
  const port = await free();
  site = `http://localhost:${port}`;
  app = spawn("node", [".next/standalone/server.js"], { env: { ...process.env, DATABASE_URL: withName(process.env.APP_DATABASE_URL!), GITHUB_KEYS_URL: `${hubUrl}/keys`, CLAMD_HOST: "", PORT: String(port), HOSTNAME: "127.0.0.1", NODE_ENV: "production" }, stdio: "ignore" });
  await expect.poll(() => fetch(`${site}/api/health`).then((r) => r.status, () => 0), { timeout: 20_000 }).toBe(200);
});
test.afterAll(async () => {
  app?.kill();
  hub?.close();
  await db?.end();
  await new Promise((r) => setTimeout(r, 300));
  await server?.unsafe(`drop database if exists ${name} with (force)`);
  await server?.end();
});

test("the database's own key starts jobs, a changed or unknown one doesn't", async () => {
  const key = `spk_${randomBytes(32).toString("hex")}`, status = async (k = key) => (await call("/api/cron/payments", k)).status;
  expect(await status()).toBe(401);
  await db`insert into scheduler_keys (name, key_hash) values ('database', ${createHash("sha256").update(key).digest("hex")})`;
  expect(await status()).toBe(200);
  expect(await status(`spk_${"0".repeat(64)}`)).toBe(401);
  // It is a key for jobs and for nothing else.
  expect((await call("/api/monitor", key)).status).toBe(401);
  expect((await step(key, { step: "claim" })).status).toBe(401);
  await db`delete from scheduler_keys`;
  expect(await status()).toBe(401);
  expect(await db`select ok, result->>'by' as by from job_runs where job = 'payments'`).toEqual([{ ok: true, by: "database" }]);
});

test("each workflow gets through its own door only", async () => {
  const jobs = "scheduled-jobs.yml", monitor = "monitor.yml", scanner = "scan-uploads.yml";
  const doors = async (token: string) => [(await call("/api/cron/payments", token)).status, (await call("/api/monitor", token)).status, (await call("/api/monitor/accounts", token, { method: "POST" })).status, (await step(token, { step: "claim" })).status];
  expect(await doors(statement(jobs))).toEqual([200, 401, 401, 401]);
  expect(await doors(statement(monitor))).toEqual([401, 200, 200, 401]);
  expect(await doors(statement(scanner))).toEqual([401, 401, 401, 204]);
  for (const change of [{ repository_id: "7" }, { ref: "refs/heads/feature" }, { event_name: "pull_request" }, { aud: "other" }]) expect(await doors(statement(monitor, change))).toEqual([401, 401, 401, 401]);
  expect((await step(statement(scanner), { step: "settle", id: 1, attempts: 1, version: "", outcome: { clean: true, error: "both" } })).status).toBe(400);
  // What the public log and issues may not repeat stays inside.
  const keys = async (token: string) => ((await (await call("/api/monitor", token)).json()) as { checks: { key: string }[] }).checks.map((c) => c.key);
  expect(await keys(statement(monitor))).not.toContain("isolation");
  expect(await keys(process.env.MONITOR_SECRET!)).toContain("isolation");
});

test("the monitor needs no stored password, and only the two synthetic accounts change", async () => {
  const others = () => db`select md5(string_agg(password_hash, '' order by id)) as h from users where email not like '%@monitor.schoolpay.invalid'`, before = await others();
  const { stdout } = await inWorkflow("monitor.yml", ["node", "scripts/monitor.mjs"], { MONITOR_STATE_FILE: test.info().outputPath("state.json"), MONITOR_RETRY_MS: "200" });
  const round = JSON.parse(stdout.trim().split("\n").at(-1)!);
  expect(round.checks).toBeGreaterThan(18);
  expect(round.failing.filter((k: string) => /^(page|sign-in|accounts|signals|health)/.test(k))).toEqual([]);
  expect(await others()).toEqual(before);
});

test("a document goes from closed to open through GitHub's scanner, and a silent scanner opens nothing", async () => {
  test.setTimeout(60_000);
  const state = async () => (await db<{ status: string; attempts: number }[]>`select status, attempts from uploads order by id desc limit 1`)[0];
  const check = inWorkflow("monitor.yml", ["node", "scripts/upload-check.mjs"], { UPLOAD_CHECK_PAUSE_MS: "300" });
  await expect.poll(async () => (await state())?.status).toBe("pending");
  await expect(scan("1")).rejects.toThrow(); // no scanner there: the round fails, the file has lost no try
  expect(await state()).toMatchObject({ status: "pending", attempts: 0 });
  const { stdout } = await scan();
  expect(JSON.parse(stdout.trim().split("\n").at(-1)!)).toMatchObject({ ok: true, clean: 1, blocked: 0 });
  expect((await check).stdout).toContain('"sha256_equal":true');

  // The same way for one the scanner never answers about, and one it blocks.
  const eicar = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE", "!$H+H*"].join("");
  const again = (text: string) => db.begin(async (tx) => { const [u] = await tx`insert into uploads (school_id, kind, file_name, size, sha256) select id, 'support', 'x.pdf', 1, 'x' from schools where slug = 'schoolpay-monitoring' returning id`; await tx`insert into upload_files (upload_id, data) values (${u.id}, ${Buffer.from(text)})`; });
  await again("SIMULATE-SLOW");
  await scan();
  expect(await state()).toMatchObject({ status: "pending", attempts: 1 });
  await again(eicar);
  await scan();
  expect(await state()).toMatchObject({ status: "blocked" });
  expect(await db`select ok, result->>'by' as by from job_runs where job = 'uploads' order by id`).toEqual([{ ok: false, by: "github" }, ...Array(3).fill({ ok: true, by: "github" })]);
});

test("the spare scheduler starts the jobs by hand or by schedule", async () => {
  const { stdout } = await inWorkflow("scheduled-jobs.yml", ["node", "scripts/start-jobs.mjs", "payments", "notifications", "subscriptions"]);
  expect(stdout).toContain('"job":"subscriptions","status":200');
  expect(stdout).toContain('health: {"status":"ok","db":"ok","jobs":"ok"}');
});
