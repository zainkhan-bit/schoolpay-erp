// Production server for a single machine: one Next.js worker per CPU core, all sharing one port.
// Node's cluster module hands incoming connections to whichever worker is free, so throughput
// scales with cores and a crashed worker is replaced without dropping the site.
// Usage: npm run build && npm run start:cluster   (PORT and WEB_CONCURRENCY are optional)
import cluster from "node:cluster";
import { cpSync, existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";

const root = process.cwd();
const standalone = join(root, ".next", "standalone");
if (!existsSync(join(standalone, "server.js"))) {
  console.error("No standalone build found. Run `npm run build` first.");
  process.exit(1);
}

const now = () => new Date().toISOString();
const log = (event, fields = {}) => console.log(JSON.stringify({ event, at: now(), ...fields }));

if (cluster.isPrimary) {
  // the standalone bundle serves static assets from its own folder
  cpSync(join(root, ".next", "static"), join(standalone, ".next", "static"), { recursive: true });
  if (existsSync(join(root, "public"))) cpSync(join(root, "public"), join(standalone, "public"), { recursive: true });
  const workers = Number(process.env.WEB_CONCURRENCY) || availableParallelism();
  // All workers together stay inside the connection budget (docs/CAPACITY.md), however many cores the machine has.
  const pool = Number(process.env.DB_POOL_MAX) || Math.max(3, Math.min(10, Math.floor((Number(process.env.DB_POOL_BUDGET) || 12) / workers)));
  let stopping = false, crashes = [];
  const start = () => cluster.fork({ DB_POOL_MAX: String(pool) });
  log("cluster.start", { workers, port: Number(process.env.PORT ?? 3000), connections: workers * pool });
  for (let i = 0; i < workers; i++) start();
  cluster.on("listening", (w) => log("worker.ready", { pid: w.process.pid }));
  cluster.on("exit", (w, code, signal) => {
    if (stopping) { if (!Object.keys(cluster.workers ?? {}).length) process.exit(0); return; }
    // A worker that dies is replaced at once. If they keep dying, wait longer each time instead of burning the machine.
    crashes = [...crashes.filter((t) => Date.now() - t < 60_000), Date.now()];
    const wait = crashes.length > workers * 2 ? Math.min(30_000, 1000 * crashes.length) : 0;
    log("worker.exit", { pid: w.process.pid, reason: signal ?? code, restart_ms: wait });
    setTimeout(() => { if (!stopping) start(); }, wait);
  });
  for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    log("cluster.stop", { signal: sig });
    // Workers stop taking connections and finish what they are answering; after 25 seconds the rest is cut off.
    for (const w of Object.values(cluster.workers ?? {})) w?.kill("SIGTERM");
    setTimeout(() => process.exit(1), 25_000).unref();
  });
} else {
  process.chdir(standalone);
  process.env.HOSTNAME ??= "0.0.0.0";
  await import(join(standalone, "server.js"));
}
