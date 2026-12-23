/**
 * Scans uploads on the machine where ClamAV runs, so the scanner needs no open port and the website no way to reach it.
 *   DATABASE_URL=<schoolpay_app connection> CLAMD_HOST=127.0.0.1 npm run scan:work               one round, for a scheduler
 *   … npm run scan:work -- --every 60                                                             keeps running
 *   SCAN_SITE=https://… CLAMD_HOST=127.0.0.1 npm run scan:work                                    inside the GitHub workflow: files come through the website
 * docs/UPLOAD_SCANNING.md describes the setup.
 */
import postgres from "postgres";
import { databaseQueue, scanDue, scannerFromEnv, scannerVersion, type InQuarantine, type Queue } from "../src/lib/scan-core";
import { workflowToken } from "./workflow-token.mjs";

const url = process.env.DATABASE_URL, site = process.env.SCAN_SITE?.replace(/\/$/, ""), scanner = scannerFromEnv(), at = process.argv.indexOf("--every"), every = at > 0 ? Number(process.argv[at + 1]) : 0;
if (Boolean(url) === Boolean(site) || !scanner || (at > 0 && !(every >= 5))) throw new Error("Set CLAMD_HOST and either DATABASE_URL or SCAN_SITE. --every takes seconds, 5 or more.");

type Done = Awaited<ReturnType<typeof scanDue>>;
type Source = { queue: Queue; begin: () => Promise<number>; finish: (run: number, ok: boolean, version: string, done: Done | null, error: string) => Promise<unknown>; close: () => Promise<void> };

function fromDatabase(url: string): Source {
  const sql = postgres(url, { max: 1, prepare: !url.includes("pooler.supabase.com:6543"), ssl: /supabase\.(co|com)/.test(url) ? "require" : undefined, onnotice: () => {},
    connection: { search_path: `${process.env.DB_SCHEMA || "public"},public` }, types: { bigint: { to: 20, from: [20], serialize: String, parse: Number } } });
  const quarantine: InQuarantine = (work) => sql.begin(async (tx) => { await tx`select app_enter_scope('worker')`; return work(tx); }) as never;
  return {
    queue: databaseQueue(quarantine),
    begin: async () => (await quarantine((tx) => tx<{ id: number }[]>`insert into job_runs (job) values ('uploads') returning id`))[0].id,
    finish: (run, ok, version, done, error) => quarantine(async (tx) => {
      const [{ cleaned }] = await tx<{ cleaned: object }[]>`select clean_uploads() as cleaned`;
      await tx`update job_runs set finished_at = now(), ok = ${ok}, result = ${tx.json({ ...done, cleaned, scanner: version, ...(error && { error }) } as never)} where id = ${run}`;
    }),
    close: () => sql.end(),
  };
}

function fromSite(site: string): Source {
  const call = async (body: object) => {
    const res = await fetch(`${site}/api/scan`, { method: "POST", headers: { authorization: `Bearer ${await workflowToken()}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`The website answered ${res.status}`);
    return res;
  };
  return {
    queue: {
      claim: async () => {
        const res = await call({ step: "claim" });
        if (res.status === 204) return undefined;
        const data = Buffer.from(await res.arrayBuffer());
        return { id: Number(res.headers.get("x-upload-id")), attempts: Number(res.headers.get("x-upload-attempts")), data: data.length ? data : null };
      },
      settle: async ({ id, attempts }, outcome, version) => (await (await call({ step: "settle", id, attempts, outcome, version })).json()).state,
    },
    begin: async () => (await (await call({ step: "begin" })).json()).run,
    finish: (run, ok, version, done) => call({ step: "finish", run, ok, version, done }),
    close: async () => {},
  };
}
const source = site ? fromSite(site) : fromDatabase(url!);

async function round() {
  const run = await source.begin();
  let done: Done | null = null, version = "", error = "";
  try {
    version = await scannerVersion(scanner!);
    done = await scanDue(source.queue, scanner!, { limit: 200 });
  } catch (e) { error = e instanceof Error ? e.message.slice(0, 120) : "Error"; }
  const ok = !error;
  await source.finish(run, ok, version, done, error);
  console.log(JSON.stringify({ event: "uploads.scanned", at: new Date().toISOString(), ok, ...done, scanner: version, ...(error && { error }) }));
  return ok;
}

let stopping = false, wake = () => {};
for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => { stopping = true; wake(); });
async function main() {
  let ok = true;
  do {
    try { ok = await round(); } catch (e) { ok = false; console.error(JSON.stringify({ event: "uploads.error", at: new Date().toISOString(), error: e instanceof Error ? e.name : "Error" })); }
    if (every && !stopping) await new Promise<void>((r) => { const t = setTimeout(r, every * 1000); wake = () => { clearTimeout(t); r(); }; });
  } while (every && !stopping);
  await source.close();
  if (!ok) process.exitCode = 1;
}
void main();
