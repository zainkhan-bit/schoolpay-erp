import { connect } from "node:net";
import type postgres from "postgres";

/**
 * The malware scan, shared by the website (src/lib/uploads.ts) and scripts/scan-worker.ts. It speaks ClamAV's own protocol, so any clamd will do.
 * A file only becomes available after an explicit "OK": no answer, an error or a strange answer is never treated as clean.
 */
export type Scanner = { host: string; port: number; timeoutMs: number };
export type Verdict = { clean: true } | { clean: false; finding: string };
export function scannerFromEnv(env: Record<string, string | undefined> = process.env): Scanner | null {
  return env.CLAMD_HOST ? { host: env.CLAMD_HOST, port: Number(env.CLAMD_PORT) || 3310, timeoutMs: Number(env.CLAMD_TIMEOUT_MS) || 20_000 } : null;
}

function ask(s: Scanner, parts: (Buffer | string)[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [], socket = connect({ host: s.host, port: s.port });
    const stop = (e: Error) => { clearTimeout(timer); socket.destroy(); reject(e); };
    // For the whole conversation, not for each silence in it.
    const timer = setTimeout(() => stop(new Error("The scanner did not answer in time")), s.timeoutMs);
    socket.on("connect", () => { for (const p of parts) socket.write(p); });
    socket.on("data", (d) => { chunks.push(d); });
    socket.on("error", (e) => stop(new Error(`The scanner could not be reached (${(e as NodeJS.ErrnoException).code ?? "error"})`)));
    socket.on("close", () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim()); });
  });
}

/** "ClamAV 1.5.5/27850/Mon Dec 21 …": the engine, and the number and date of its signatures. */
export const scannerVersion = async (s: Scanner) => (await ask(s, ["zVERSION\0"])).slice(0, 120);

export async function scanBytes(s: Scanner, data: Uint8Array): Promise<Verdict> {
  const size = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; }, parts: (Buffer | string)[] = ["zINSTREAM\0"];
  for (let i = 0; i < data.length; i += 65_536) { const c = Buffer.from(data.subarray(i, i + 65_536)); parts.push(size(c.length), c); }
  return readAnswer(await ask(s, [...parts, size(0)]));
}
export function readAnswer(answer: string): Verdict {
  if (answer === "stream: OK") return { clean: true };
  const found = /^stream: (.+) FOUND$/.exec(answer)?.[1];
  if (found) return { clean: false, finding: found.slice(0, 120) };
  throw new Error("The scanner gave no usable answer");
}

/** Minutes to wait after each failed try. After the last one the file counts as "Scan failed" and somebody has to look at it: about 17 hours in all. */
export const RETRY_MINUTES = [1, 2, 5, 15, 60, 240, 720] as const;
export const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;
/** A claimed file belongs to one scanner for this long. If that process dies, another one takes the file. */
const LEASE = "5 minutes";

type Tx = postgres.TransactionSql;
/** Runs `work` in one transaction that may read quarantine. */
export type InQuarantine = <T>(work: (tx: Tx) => Promise<T>) => Promise<T>;

/** A file taken for scanning. `attempts` is part of the claim: only the newest one may write the result. */
export type Claim = { id: number; attempts: number; data: Buffer | null };
export type Outcome = Verdict | { error: string };
export type State = "clean" | "blocked" | "failed" | "retry";
/** Where the scanner gets its files: the database itself, or the website's /api/scan (scripts/scan-worker.ts). */
export type Queue = { claim: () => Promise<Claim | undefined>; settle: (file: Pick<Claim, "id" | "attempts">, outcome: Outcome, version: string) => Promise<State | null> };

export const databaseQueue = (quarantine: InQuarantine, only?: number): Queue => ({
  claim: () => quarantine(async (tx) => {
    const [f] = await tx<Claim[]>`
      update uploads u set attempts = attempts + 1, next_try_at = now() + ${LEASE}::interval
      where id = (select id from uploads where status = 'pending' and next_try_at <= now() ${only ? tx`and id = ${only}` : tx``} order by next_try_at limit 1 for update skip locked)
      returning id, attempts, (select data from upload_files where upload_id = u.id) as data`;
    return f;
  }),
  // Only the claim that is still current may write the result, so a slow scanner can't overrule a later one.
  settle: ({ id, attempts }, outcome, version) => quarantine(async (tx) => {
    const [{ there }] = await tx<{ there: boolean }[]>`select exists (select 1 from upload_files where upload_id = ${id}) as there`;
    const status = !there ? "failed" : !("error" in outcome) ? (outcome.clean ? "clean" : "blocked") : attempts >= MAX_ATTEMPTS ? "failed" : "retry";
    const finding = "error" in outcome ? outcome.error : outcome.clean ? "" : outcome.finding, wait = RETRY_MINUTES[Math.min(attempts, RETRY_MINUTES.length) - 1];
    const saved = status === "retry"
      ? await tx`update uploads set finding = ${finding}, next_try_at = now() + make_interval(mins => ${wait}) where id = ${id} and status = 'pending' and attempts = ${attempts}`
      : await tx`update uploads set status = ${status}, finding = ${finding}, scanner = ${version}, scanned_at = now() where id = ${id} and status = 'pending' and attempts = ${attempts}`;
    return saved.count ? status : null;
  }),
});

export async function scanDue(queue: Queue, scanner: Scanner, opts: { limit?: number } = {}) {
  const done = { clean: 0, blocked: 0, retry: 0, failed: 0 };
  let version = "";
  for (let n = 0; n < (opts.limit ?? 20); n++) {
    const file = await queue.claim();
    if (!file) break;
    let outcome: Outcome;
    try {
      if (!file.data) throw new Error("The file is missing");
      version ||= await scannerVersion(scanner);
      outcome = await scanBytes(scanner, file.data);
    } catch (e) { outcome = { error: e instanceof Error ? e.message.slice(0, 120) : "Error" }; }
    const state = await queue.settle(file, outcome, version);
    if (state) done[state]++;
    // The scanner itself is away: the other files would only use up their tries.
    if (state === "retry") break;
  }
  return done;
}
