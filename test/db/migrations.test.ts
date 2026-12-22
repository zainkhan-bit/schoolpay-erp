import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { asSqlFile, baseline, baselineSql, checksum, fingerprint, migrate, readMigrations, status, type Migration } from "../../scripts/migrations";
import { dropDatabases, freshDatabase } from "./database";

const files = readMigrations(), last = files.at(-1)!.name;
/** The oldest release that is supported as a starting point: the schema the live site had before report filters. */
const SUPPORTED = files.filter((f) => f.name < "0031");
const extra = (name: string, body: string): Migration => ({ name, body, checksum: checksum(body) });
afterAll(dropDatabases);

describe("migration ledger", () => {
  it("installs an empty database, and running it again changes nothing", async () => {
    const { db } = await freshDatabase();
    expect(await migrate(db, files)).toHaveLength(files.length);
    const before = await fingerprint(db, "public");
    expect(await migrate(db, files)).toEqual([]);
    expect(await fingerprint(db, "public")).toEqual(before);
    expect(await status(db, files)).toMatchObject({ pending: [], problems: [], needsBaseline: false });
  });

  it("upgrades an earlier release that has data and no ledger, and ends with the same schema as a fresh install", async () => {
    const [{ db: old }, { db: fresh }] = await Promise.all([freshDatabase(), freshDatabase()]);
    for (const f of SUPPORTED) await old.unsafe(f.body);
    await old`insert into schools (id, name, slug) values (1, 'Old School', 'old-school')`;
    await old`insert into academic_years (school_id, name, starts_on, ends_on, is_current) values (1, '2026-27', '2026-04-01', '2027-03-31', true)`;
    await old`insert into classes (id, school_id, name, grade_level) values (1, 1, 'Grade 5', 5)`;
    await old`insert into sections (id, class_id, name) values (1, 1, 'A')`;
    const [s] = await old`insert into students (school_id, admission_no, full_name, gender, section_id, joined_on) values (1, 'A-1', 'Old Student', 'male', 1, '2026-04-01') returning id`;
    await old`insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount, paid, status) values (1, ${s.id}, 'INV-1', 'April', '2026-04-01', '2026-04-10', 5000, 2000, 'partial')`;

    await expect(migrate(old, files)).rejects.toThrow(/baseline/);
    // Claiming a newer version than the database really has is refused.
    await expect(baseline(old, last, files)).rejects.toThrow(/does not match/);
    expect(await baseline(old, SUPPORTED.at(-1)!.name, files)).toHaveLength(SUPPORTED.length);
    // A later baseline looks only at its own scratch copy, also when files between them copy data from tables that are already there.
    const { db: later } = await freshDatabase();
    const through = files.filter((f) => f.name < "0039");
    for (const f of through) await later.unsafe(f.body);
    await later`insert into schools (id, name, slug) values (1, 'Old School', 'old-school')`;
    await later`insert into academic_years (school_id, name, starts_on, ends_on, is_current) values (1, '2026-27', '2026-04-01', '2027-03-31', true)`;
    await later`insert into classes (id, school_id, name, grade_level) values (1, 1, 'Grade 5', 5)`;
    await later`insert into sections (id, class_id, name) values (1, 1, 'A')`;
    await later`insert into students (school_id, admission_no, full_name, gender, section_id, joined_on) values (1, 'A-1', 'Old Student', 'male', 1, '2026-04-01')`;
    expect(await baseline(later, through.at(-1)!.name, files)).toHaveLength(through.length);
    expect(await migrate(old, files)).toEqual(files.slice(SUPPORTED.length).map((f) => f.name));
    await migrate(fresh, files);
    const [a, b] = [await fingerprint(old, "public"), await fingerprint(fresh, "public")];
    expect([...b].filter((x) => !a.has(x))).toEqual([]);
    expect([...a].filter((x) => !b.has(x))).toEqual([]);
    expect((await old`select amount - paid as due from invoices where invoice_no = 'INV-1'`)[0].due).toBe(3000);
    expect((await old`select count(*)::int as n from students where full_name = 'Old Student'`)[0].n).toBe(1);
  });

  it("applies each file once when three deploys start together", async () => {
    const { db, url } = await freshDatabase();
    const { default: postgres } = await import("postgres");
    const others = [postgres(url, { max: 1, onnotice: () => {} }), postgres(url, { max: 1, onnotice: () => {} })];
    const ran = await Promise.all([db, ...others].map((c) => migrate(c, files)));
    expect(ran.flat().sort()).toEqual(files.map((f) => f.name));
    await Promise.all(others.map((c) => c.end()));
  });

  it("rolls a failed migration back completely, keeps the ones before it, and continues after the fix", async () => {
    const { db } = await freshDatabase();
    const good = extra("9001_good.sql", "create table good (id int);"), bad = extra("9002_bad.sql", "create table half (id int); update schools set nope = 1;"), after = extra("9003_after.sql", "create table after_it (id int);");
    await expect(migrate(db, [...files, good, bad, after])).rejects.toThrow(/9002_bad.sql failed and was rolled back.*nope/);
    const has = async (t: string) => (await db`select to_regclass(${t}) as t`)[0].t !== null;
    expect([await has("good"), await has("half"), await has("after_it")]).toEqual([true, false, false]);
    expect((await status(db, [...files, good, bad, after])).pending.map((f) => f.name)).toEqual(["9002_bad.sql", "9003_after.sql"]);
    expect(await migrate(db, [...files, good, extra("9002_bad.sql", "create table half (id int);"), after])).toEqual(["9002_bad.sql", "9003_after.sql"]);
  });

  it("refuses edited, out-of-order and missing files", async () => {
    const { db } = await freshDatabase();
    const base = [extra("0001_a.sql", "create table a (id int);"), extra("0003_c.sql", "create table c (id int);")];
    await migrate(db, base);
    await expect(migrate(db, [extra("0001_a.sql", "create table a (id bigint);"), base[1]])).rejects.toThrow(/changed after it was applied/);
    await expect(migrate(db, [base[0], extra("0002_b.sql", "select 1"), base[1]])).rejects.toThrow(/higher number/);
    await expect(migrate(db, [base[0]])).rejects.toThrow(/missing from this release/);
    expect(await migrate(db, [extra("0001_a.sql", "create table a (id int);"), base[1]].map((f) => ({ ...f, checksum: checksum(f.body.replace(/\n/g, "\r\n")) })))).toEqual([]);
  });

  it("writes SQL files for a host that is reached through a SQL editor", async () => {
    const { db } = await freshDatabase("schoolpay_test", 1);
    for (const f of SUPPORTED) await db.unsafe(f.body);
    await db.unsafe(baselineSql(SUPPORTED, "public"));
    const release = asSqlFile(files.slice(SUPPORTED.length), "public");
    await db.unsafe(release);
    expect(await status(db, files)).toMatchObject({ pending: [], problems: [] });
    await expect(db.unsafe(release)).rejects.toThrow(/already applied/);
    await db.unsafe("rollback");
  });

  it("keeps the website's role away from the ledger", async () => {
    const { db } = await freshDatabase();
    await migrate(db, files);
    expect((await db`select has_table_privilege('schoolpay_app', 'schema_migrations', 'select') as ok`)[0].ok).toBe(false);
  });
});

it("every migration file name has a number of its own", () => {
  expect(new Set(files.map((f) => f.name.slice(0, 4))).size).toBe(files.length);
  expect(readFileSync("db/migrations/" + last, "utf8").length).toBeGreaterThan(0);
});
