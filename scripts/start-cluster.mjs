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

if (cluster.isPrimary) {
  // the standalone bundle serves static assets from its own folder
  cpSync(join(root, ".next", "static"), join(standalone, ".next", "static"), { recursive: true });
  if (existsSync(join(root, "public"))) cpSync(join(root, "public"), join(standalone, "public"), { recursive: true });
  const workers = Number(process.env.WEB_CONCURRENCY) || availableParallelism();
  console.log(`School Pay: starting ${workers} workers on port ${process.env.PORT ?? 3000}`);
  for (let i = 0; i < workers; i++) cluster.fork();
  cluster.on("exit", (w, code, signal) => {
    if (signal === "SIGTERM" || code === 0) return;
    console.warn(`worker ${w.process.pid} exited (${signal ?? code}); starting a new one`);
    cluster.fork();
  });
  for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { for (const w of Object.values(cluster.workers ?? {})) w?.kill("SIGTERM"); process.exit(0); });
} else {
  process.chdir(standalone);
  process.env.HOSTNAME ??= "0.0.0.0";
  await import(join(standalone, "server.js"));
}
