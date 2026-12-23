/**
 * Creates (or repairs) the synthetic school the outside monitor signs in to: scripts/monitor-setup.sql.
 *   DATABASE_URL=… MONITOR_PASSWORD=… npm run monitor:setup
 * The password is for a monitor on a machine of your own. The one on GitHub needs none, so there it may be left out.
 */
import { readFileSync } from "node:fs";
import bcrypt from "bcryptjs";
import postgres from "postgres";

const url = process.env.DATABASE_URL, password = process.env.MONITOR_PASSWORD;
if (!url) throw new Error("Set DATABASE_URL to the owner's connection");
if (password !== undefined && password.length < 20) throw new Error("Set MONITOR_PASSWORD to a random password of at least 20 characters, for example from: openssl rand -base64 24");
const sql = postgres(url, { max: 1, onnotice: () => {}, connection: process.env.DB_SCHEMA ? { search_path: `${process.env.DB_SCHEMA},public,extensions` } : {}, ssl: /supabase\.(co|com)/.test(url) ? "require" : undefined, prepare: !url.includes(":6543") });

async function main() {
  const hash = password && await bcrypt.hash(password, 12);
  await sql.begin(async (tx) => {
    await tx.unsafe(readFileSync(new URL("./monitor-setup.sql", import.meta.url), "utf8"));
    if (hash) await tx`update users set password_hash = ${hash}, failed_logins = 0, status = 'active', locked_until = null where email in ('parent@monitor.schoolpay.invalid', 'accountant@monitor.schoolpay.invalid')`;
  });
  await sql.end();
  console.log(password ? "The monitoring school is ready. Put the same MONITOR_PASSWORD into the monitor's settings." : "The monitoring school is ready.");
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
