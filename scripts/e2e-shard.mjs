// Prints the spec files of one shard. Files are spread by how long they take, so the parts finish together.
// The payment specs share one provider simulator, so they always stay in the same shard.
import { readdirSync } from "node:fs";
const [part, of] = process.argv.slice(2).map(Number);
if (!(part >= 1 && part <= of)) throw new Error("Usage: e2e-shard.mjs <part> <parts>");
/** Rough seconds on a CI machine. A file that isn't listed counts as 20. */
const cost = { accessibility: 420, workflows: 170, roles: 150, mobile: 130, filters: 70, promotion: 60, "teacher-assignments": 60, placement: 50, passing: 50, saas: 40, payments: 200 };
const groups = new Map();
for (const f of readdirSync("e2e").filter((x) => x.endsWith(".spec.ts")).sort()) {
  const name = f.replace(".spec.ts", ""), key = /^(payment-|online-)/.test(name) ? "payments" : name;
  groups.set(key, [...(groups.get(key) ?? []), f]);
}
const shards = Array.from({ length: of }, () => ({ time: 0, files: [] }));
for (const [key, files] of [...groups].sort((a, b) => (cost[b[0]] ?? 20) - (cost[a[0]] ?? 20))) {
  const least = shards.reduce((a, b) => (b.time < a.time ? b : a));
  least.time += cost[key] ?? 20; least.files.push(...files);
}
console.log(shards[part - 1].files.map((f) => `e2e/${f}`).join("\n"));
