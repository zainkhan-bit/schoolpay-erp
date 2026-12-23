// Starts scheduled jobs from GitHub (.github/workflows/scheduled-jobs.yml) and shows the public health answer afterwards.
import { workflowToken } from "./workflow-token.mjs";

const site = (process.env.APP_URL ?? "").replace(/\/$/, ""), jobs = process.argv.slice(2);
if (!site || !jobs.length) throw new Error("Set APP_URL and name at least one job");
for (const job of jobs) {
  // Only the status is printed: the log of a public repository is public.
  const status = await fetch(`${site}/api/cron/${job}`, { headers: { authorization: `Bearer ${await workflowToken()}` }, signal: AbortSignal.timeout(90_000) }).then((r) => r.status, () => 0);
  console.log(JSON.stringify({ event: "job.started", job, status }));
  if (status !== 200) process.exitCode = 1;
}
console.log("health:", await fetch(`${site}/api/health`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.text(), () => "no answer"));
