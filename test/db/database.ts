import { randomBytes } from "node:crypto";
import postgres from "postgres";

const server = process.env.TEST_DATABASE_URL;
if (!server) throw new Error("Set TEST_DATABASE_URL to a disposable PostgreSQL server, for example postgres://schoolpay:schoolpay@localhost:5432/postgres");
if (!["localhost", "127.0.0.1", "postgres"].includes(new URL(server).hostname)) throw new Error("Database tests only run against a local server.");

const made: { name: string; db: postgres.Sql }[] = [];
export const urlOf = (name: string) => Object.assign(new URL(server), { pathname: `/${name}` }).toString();
export async function onServer<T>(fn: (admin: postgres.Sql) => Promise<T>) {
  const admin = postgres(server!, { max: 1, onnotice: () => {} });
  try { return await fn(admin); } finally { await admin.end(); }
}
/** An empty database for one test. */
export async function freshDatabase(prefix = "schoolpay_test", max = 4) {
  const name = `${prefix}_${randomBytes(5).toString("hex")}`;
  await onServer((admin) => admin`create database ${admin(name)}`);
  const db = postgres(urlOf(name), { max, onnotice: () => {}, types: { numeric: { to: 1700, from: [1700], serialize: String, parse: Number }, bigint: { to: 20, from: [20], serialize: String, parse: Number } } });
  made.push({ name, db });
  return { name, db, url: urlOf(name) };
}
export async function dropDatabases() {
  for (const { db } of made) await db.end();
  await onServer(async (admin) => { for (const { name } of made.splice(0)) await admin`drop database if exists ${admin(name)} with (force)`; });
}
