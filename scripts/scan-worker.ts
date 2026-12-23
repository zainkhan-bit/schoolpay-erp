/**
 * Scans uploads on the machine where ClamAV runs, so the scanner needs no open port and the website no way to reach it.
 *   DATABASE_URL=<schoolpay_app connection> CLAMD_HOST=127.0.0.1 npm run scan:work               one round, for a scheduler
 *   … npm run scan:work -- --every 60                                                             keeps running
 * docs/UPLOAD_SCANNING.md describes the setup.
 */
import postgres from "postgres";
import { scanDue, scannerFromEnv, scannerVersion, type InQuarantine } from "../src/lib/scan-core";

const url = process.env.DATABASE_URL, scanner = scannerFromEnv(), at = process.argv.indexOf("--every"), every = at > 0 ? Number(process.argv[at + 1]) : 0;
if (!url || !scanner || (at > 0 && !(every >= 5))) throw new Error("Set DATABASE_URL and CLAMD_HOST. --every takes seconds, 5 or more.");
const sql = postgres(url, { max: 1, prepare: !url.includes("pooler.supabase.com:6543"), ssl: /supabase\.(co|com)/.test(url) ? "require" : undefined, onnotice: () => {},
  connection: { search_path: `${process.env.DB_SCHEMA || "public"},public` }, types: { bigint: { to: 20, from: [20], serialize: String, parse: Number } } });
const quarantine: InQuarantine = (work) => sql.begin(async (tx) => { await tx`select app_enter_scope('worker')`; return work(tx); }) as never;

async function round() {
  const [{ id }] = await quarantine((tx) => tx<{ id: number }[]>`insert into job_runs (job) values ('uploads') returning id`);
  let ok = false, result: object = {};
  try {
    const version = await scannerVersion(scanner!);
    result = { ...(await scanDue(quarantine, scanner!, { limit: 200 })), cleaned: (await quarantine((tx) => tx<{ r: object }[]>`select clean_uploads() as r`))[0].r, scanner: version };
    ok = true;
  } catch (e) { result = { error: e instanceof Error ? e.message.slice(0, 120) : "Error" }; }
  await quarantine((tx) => tx`update job_runs set finished_at = now(), ok = ${ok}, result = ${tx.json(result as never)} where id = ${id}`);
  console.log(JSON.stringify({ event: "uploads.scanned", at: new Date().toISOString(), ok, ...result }));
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
  await sql.end();
  if (!ok) process.exitCode = 1;
}
void main();
