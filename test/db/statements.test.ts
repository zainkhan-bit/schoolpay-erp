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

it("work done together is saved as one, also when other functions do part of it", async () => {
  const { sql, together, withSchool, asAuth } = app;
  const count = async (like: string) => (await sql<{ n: number }[]>`select count(*)::int as n from notes where body like ${like}`)[0].n;
  const helper = (body: string) => sql.begin((tx) => tx`insert into notes (school_id, body) values (app_school(), ${body})`);
  await withSchool(3, async () => {
    await expect(together(async () => { await sql`insert into notes (school_id, body) values (3, 'half-1')`; await helper("half-2"); throw new Error("stopped"); })).rejects.toThrow("stopped");
    expect(await count("half-%")).toBe(0);

    let late: Promise<number> | undefined, inside = 0;
    const answer = await together(async () => {
      await sql`insert into notes (school_id, body) values (3, 'whole-1')`;
      await together(() => helper("whole-2"));
      inside = await count("whole-%");
      // An inner step may fail and be caught without losing the rest.
      await helper("whole-1").catch(() => {});
      // Another scope has other rights, so it works on its own connection and doesn't see unfinished work.
      expect(await asAuth(() => sql`select app_scope() as scope, (select count(*)::int from notes where body like 'whole-%') as n`)).toMatchObject([{ scope: "auth", n: 0 }]);
      late = new Promise((done) => setTimeout(() => done(count("whole-%")), 200));
      return "saved";
    });
    expect([answer, inside, await count("whole-%"), await late]).toEqual(["saved", 2, 2, 2]);
  });
});
