/** A school that leaves: its export has no secrets, its deletion is complete, and the other schools don't change. */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { migrate } from "../../scripts/migrations";
import { countSchool, deleteSchool, exportSchool } from "../../scripts/school-data";
import { dropDatabases, freshDatabase } from "./database";

const dir = mkdtempSync(join(tmpdir(), "schoolpay-leaves-"));
let db: Awaited<ReturnType<typeof freshDatabase>>["db"], other: number;
beforeAll(async () => {
  ({ db } = await freshDatabase());
  await migrate(db);
  await db.unsafe(readFileSync("db/seed.sql", "utf8"));
  [{ id: other }] = await db<{ id: number }[]>`select id from schools where id <> 1 order by id limit 1`;
}, 90_000);
afterAll(async () => { await dropDatabases(); rmSync(dir, { recursive: true, force: true }); });

it("exports a school's records without secrets or another school's rows", async () => {
  const folder = join(dir, "export"), r = await exportSchool(db, 1, folder);
  expect(r.counts.students).toBeGreaterThan(100);
  expect(readFileSync(join(folder, "users.csv"), "utf8").split("\n")[0]).not.toMatch(/password|secret/);
  const everything = readdirSync(folder).filter((f) => f.endsWith(".csv")).map((f) => readFileSync(join(folder, f), "utf8")).join("\n");
  expect(everything).not.toContain("$2b$");
  const [foreign] = await db<{ email: string }[]>`select email from users where school_id = ${other} limit 1`;
  expect(everything).not.toContain(foreign.email);
  await expect(exportSchool(db, 1, folder)).rejects.toThrow(/EEXIST/);
  await expect(exportSchool(db, 999_999, join(dir, "none"))).rejects.toThrow("no school");
  expect(existsSync(join(dir, "none"))).toBe(false);
});

it("deletes only a suspended school named exactly, keeps its invoices, and leaves the others alone", async () => {
  const [school] = await db<{ name: string }[]>`select name from schools where id = 1`;
  const others = async () => JSON.stringify(await countSchool(db, other));
  const before = await others(), bills = await db`select id from platform_invoices where school_id = 1`;
  await expect(deleteSchool(db, 1, "Something else")).rejects.toThrow("does not match");
  await expect(deleteSchool(db, 1, school.name)).rejects.toThrow("Suspend");
  await db`update schools set status = 'suspended' where id = 1`;
  const { counts } = await deleteSchool(db, 1, school.name);
  expect(counts.students).toBeGreaterThan(100);
  expect(await countSchool(db, 1)).toEqual({});
  expect(await others()).toBe(before);
  expect(await db`select id from platform_invoices where school_id = 1`).toEqual(bills);
  expect((await db`select action from audit_log where action = 'tenant.deleted'`).length).toBe(1);
  // The rules that rested during the deletion are back.
  expect((await db`show session_replication_role`)[0].session_replication_role).toBe("origin");
});
