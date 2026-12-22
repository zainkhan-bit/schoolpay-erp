/** How the website sends one statement: with its school's context, committed before the caller goes on, and undone when it fails. */
import { inspect } from "node:util";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { migrate } from "../../scripts/migrations";
import { dropDatabases, freshDatabase } from "./database";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
let app: typeof import("../../src/lib/db"), owner: Awaited<ReturnType<typeof freshDatabase>>["db"];

beforeAll(async () => {
  const made = await freshDatabase();
  owner = made.db;
  await migrate(owner);
  await owner`create table notes (id serial primary key, school_id int not null, body text unique, later int unique deferrable initially deferred)`;
  process.env.DATABASE_URL = made.url;
  app = await import("../../src/lib/db");
});
afterAll(async () => { await app.sql.end(); await dropDatabases(); });

it("a write is visible to the very next read, on any connection", async () => {
  let missing = 0, n = 0;
  const until = Date.now() + 5_000;
  await Promise.all(Array.from({ length: 30 }, (_, w) => app.withSchool(w + 1, async () => {
    while (Date.now() < until) {
      const body = `${w}-${n++}`;
      await app.sql`insert into notes (school_id, body) values (app_school(), ${body})`;
      const [row] = await app.sql<{ school_id: number }[]>`select school_id from notes where body = ${body}`;
      if (row?.school_id !== w + 1) missing++;
    }
  })));
  expect(n).toBeGreaterThan(1000);
  expect(missing).toBe(0);
});

it("errors reach the caller, also the ones found at commit, and the connection stays usable", async () => {
  await app.withSchool(1, async () => {
    const { sql } = app;
    await expect(sql`select 1 / ${0}::int`).rejects.toThrow("division by zero");
    await sql`insert into notes (school_id, body, later) values (1, 'first', 7)`;
    await expect(sql`insert into notes (school_id, body, later) values (1, 'second', 7)`).rejects.toThrow(/duplicate key/);
    expect(await sql`select body from notes where later = 7`).toMatchObject([{ body: "first" }]);
    expect(await sql`select app_school() as school`).toMatchObject([{ school: 1 }]);
  });
  await expect(app.withSchool(0, () => app.sql`select 1`)).rejects.toThrow("needs a school id");
});

it("an error keeps its code and constraint, and loses the values PostgreSQL quotes", async () => {
  await app.withSchool(1, async () => {
    const secret = "ali.khan@example.com", all = async (run: () => PromiseLike<unknown>) => {
      const e = await Promise.resolve().then(run).then(() => null, (x) => x);
      expect(inspect(e) + String(e?.stack)).not.toContain("ali.khan");
      return e as { code: string; constraint_name?: string; message: string };
    };
    await app.sql`insert into notes (school_id, body) values (1, ${secret})`;
    expect(await all(() => app.sql`insert into notes (school_id, body) values (1, ${secret})`)).toMatchObject({ code: "23505", constraint_name: "notes_body_key" });
    expect(await all(() => app.sql.begin((tx) => tx`insert into notes (school_id, body) values (1, ${secret})`))).toMatchObject({ code: "23505" });
    expect(await all(() => app.sql`select ${secret}::text::int`)).toMatchObject({ code: "22P02", message: "invalid input syntax for type integer" });
  });
});
