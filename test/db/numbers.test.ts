/** Numbers and limits that hold when the platform grows. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { migrate } from "../../scripts/migrations";
import { isStudentUid } from "../../src/lib/identity-core";
import { dropDatabases, freshDatabase } from "./database";

let db: Awaited<ReturnType<typeof freshDatabase>>["db"], school: number;
beforeAll(async () => {
  ({ db } = await freshDatabase());
  await migrate(db);
  const [plan] = await db<{ id: number }[]>`insert into subscription_plans (name, max_students) values ('Test', 100) returning id`;
  [{ id: school }] = await db<{ id: number }[]>`insert into schools (name, slug, plan_id) values ('Numbers', 'numbers', ${plan.id}) returning id`;
});
afterAll(dropDatabases);

it("student IDs stay unique and valid past the 99,999th", async () => {
  await db`select setval('learner_uid_seq', 99997)`;
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    const [s] = await db<{ learner_id: number }[]>`insert into students (school_id, admission_no, full_name, gender) values (${school}, ${`N-${i}`}, ${`Student ${i}`}, 'male') returning learner_id`;
    const [l] = await db<{ uid: string }[]>`select uid from learners where id = ${s.learner_id}`;
    ids.push(l.uid);
  }
  expect(new Set(ids).size).toBe(5);
  expect(ids.map((i) => i.length)).toEqual([8, 8, 9, 9, 9]);
  expect(ids.every(isStudentUid)).toBe(true);
});

it("platform invoice numbers and institutional addresses stay unique past 99,999", async () => {
  await db`select setval('platform_invoice_no_seq', 99999)`;
  expect((await db<{ no: string }[]>`select next_platform_invoice_no() as no from generate_series(1, 2)`).map((r) => r.no)).toEqual(["SP-INV-100000", "SP-INV-100001"]);
  await db`insert into identity_counters (school_id, kind, last_value) values (${school}, 'staff', 99999) on conflict (school_id, kind) do update set last_value = 99999`;
  const made: string[] = [];
  for (const n of [1, 2]) {
    const [u] = await db<{ id: number }[]>`insert into users (school_id, name, email, password_hash, role) values (${school}, 'Teacher', ${`t${n}@numbers.test`}, 'x', 'teacher') returning id`;
    made.push((await db<{ a: string }[]>`select assign_institutional_email(${u.id}) as a`)[0].a.split("@")[0]);
  }
  expect(made).toEqual(["tch100000", "tch100001"]);
});

it("the staff count takes in logins without an employee record, and nobody twice", async () => {
  const [before] = await db<{ staff: number }[]>`select staff from schools s cross join lateral (select (select count(*) from users where school_id = s.id)::int as staff) x where s.id = ${school}`;
  await db.begin(async (tx) => {
    await tx`select set_config('app.scope', 'platform', true)`;
    const count = async () => (await tx<{ staff: number }[]>`select staff from school_counts(${school})`)[0]?.staff;
    const first = await count();
    expect(first).toBe(before.staff);
    const [u] = await tx<{ id: number }[]>`select id from users where school_id = ${school} limit 1`;
    await tx`insert into employees (school_id, user_id, employee_no, name, designation, department, joined_on) values (${school}, ${u.id}, 'E-1', 'Teacher', 'Teacher', 'Academics', current_date)`;
    expect(await count()).toBe(first);
  });
});
