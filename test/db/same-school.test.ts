/** No record can point to a record of another school, whoever writes it. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { migrate } from "../../scripts/migrations";
import { dropDatabases, freshDatabase } from "./database";

let db: Awaited<ReturnType<typeof freshDatabase>>["db"];
beforeAll(async () => {
  ({ db } = await freshDatabase());
  await migrate(db);
  await db.unsafe(readFileSync("db/seed.sql", "utf8"));
}, 90_000);
afterAll(dropDatabases);

/** Links to a person who acted (created_by and the like) may lead to platform staff, who belong to no school. */
const linksToOtherTables = () => db<{ link: string; guarded: boolean }[]>`
  select c.relname || '.' || a.attname as link, exists (select 1 from pg_constraint o where o.contype = 'f' and o.conrelid = k.conrelid and o.confrelid = k.confrelid
    and array_length(o.conkey, 1) = 2 and o.conkey @> array[a.attnum, cs.attnum]) as guarded
  from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_class p on p.oid = k.confrelid join pg_attribute a on a.attrelid = c.oid and a.attnum = k.conkey[1]
    join pg_attribute cs on cs.attrelid = c.oid and cs.attname = 'school_id' join pg_attribute ps on ps.attrelid = p.oid and ps.attname = 'school_id'
  where k.contype = 'f' and array_length(k.conkey, 1) = 1 and a.attnum <> cs.attnum and c.relnamespace = 'public'::regnamespace and p.relname <> 'users'`;

it("guards every link between two tables of a school, also in tables added later", async () => {
  const links = await linksToOtherTables();
  expect(links.length).toBeGreaterThan(50);
  expect(links.filter((l) => !l.guarded).map((l) => l.link)).toEqual([]);
});

it("refuses a foreign link and keeps the rules on delete", async () => {
  const [other] = await db<{ id: number }[]>`select id from schools where id <> 1 order by id limit 1`;
  const [mine] = await db<{ id: number }[]>`insert into routes (school_id, code, name) values (1, 'T-1', 'Mine') returning id`;
  const [theirs] = await db<{ id: number }[]>`insert into routes (school_id, code, name) values (${other.id}, 'T-1', 'Theirs') returning id`;
  const [bus] = await db<{ id: number }[]>`insert into vehicles (school_id, reg_no, route_id) values (1, 'TEST-1', ${mine.id}) returning id`;
  await expect(db`update vehicles set route_id = ${theirs.id} where id = ${bus.id}`).rejects.toThrow(/same_school/);
  // The route goes, the bus stays with its school.
  await db`delete from routes where id = ${mine.id}`;
  expect((await db`select route_id, school_id from vehicles where id = ${bus.id}`)[0]).toEqual({ route_id: null, school_id: 1 });
  const [pupil] = await db<{ id: number; user_id: number }[]>`select id, user_id from students where school_id = 1 and user_id is not null limit 1`;
  const [login] = await db<{ id: number }[]>`select id from users where school_id = ${other.id} limit 1`;
  await expect(db`update students set user_id = ${login.id} where id = ${pupil.id}`).rejects.toThrow(/same_school/);
});
