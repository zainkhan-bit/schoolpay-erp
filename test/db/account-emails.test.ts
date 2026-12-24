/** Moving existing accounts to verified addresses: sign-in stays as it was, and only real proof counts. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { migrate, readMigrations } from "../../scripts/migrations";
import { dropDatabases, freshDatabase } from "./database";

const files = readMigrations();
let db: Awaited<ReturnType<typeof freshDatabase>>["db"];
const id: Record<string, number> = {};
let before: unknown;
const accounts = () => db`select id, email, password_hash, role, status, school_id, email_verified_at from users order by id`;

beforeAll(async () => {
  ({ db } = await freshDatabase());
  await migrate(db, files.filter((f) => f.name < "0052"));
  await db`insert into schools (id, name, slug) values (1, 'Old School', 'old-school')`;
  const user = async (name: string, status = "active") => {
    [{ id: id[name] }] = await db<{ id: number }[]>`insert into users (school_id, name, email, password_hash, role, status, email_verified_at) values (1, ${name}, ${`${name}@Home.test`}, 'x', 'teacher', ${status}, now()) returning id`;
  };
  const log = (name: string, action: string, ago: string, details: Record<string, string> = {}, about = false) =>
    db`insert into audit_log (school_id, user_id, action, entity, entity_id, details, created_at) values (1, ${about ? null : id[name]}, ${action}, 'user', ${String(id[name])}, ${db.json(details)}, now() - ${ago}::interval)`;
  for (const n of ["proved", "unknown", "never-sent", "too-late", "invited", "choice", "school-id"]) await user(n);
  await user("closed", "disabled");
  for (const n of ["proved", "invited", "choice", "school-id", "closed"]) { await log(n, "auth.reset_requested", "10 days", { delivery: "sent" }); await log(n, "auth.password_reset", "9 days 23 hours 50 minutes"); }
  // An administrator handed over a link in between, so it may not have been the emailed one.
  await log("invited", "user.invite_resent", "9 days 23 hours 55 minutes", {}, true);
  await log("never-sent", "auth.reset_requested", "10 days", { delivery: "failed" }); await log("never-sent", "auth.password_reset", "9 days 23 hours 50 minutes");
  await log("too-late", "auth.reset_requested", "10 days", { delivery: "sent" }); await log("too-late", "auth.password_reset", "9 days");
  await db`insert into notification_settings (user_id, email) values (${id.choice}, false)`;
  await db`insert into user_identities (user_id, school_id, value) values (${id["school-id"]}, 1, 'school-id@home.test')`;
  before = await accounts();
  await migrate(db, files);
}, 90_000);
afterAll(dropDatabases);

it("changes no account: sign-in names, passwords, roles and schools are as before", async () => {
  expect(await accounts()).toEqual(before);
});

it("takes over only addresses whose mailbox was really used, and asks everyone else", async () => {
  const rows = await db<{ name: string; address: string }[]>`select u.name, e.address from user_emails e join users u on u.id = e.user_id where e.verified_at is not null order by u.name`;
  expect(rows).toEqual([{ name: "choice", address: "choice@home.test" }, { name: "proved", address: "proved@home.test" }]);
});

it("keeps alerts as people had them, and starts everyone else in the app only", async () => {
  const on = await db<{ name: string }[]>`select u.name from alert_addresses a join users u on u.id = a.user_id`;
  expect(on.map((r) => r.name)).toEqual(["proved"]);
  const [d] = await db`insert into notification_settings (user_id) values (${id.unknown}) returning email, mailbox, whatsapp`;
  expect(d).toEqual({ email: false, mailbox: false, whatsapp: false });
});

it("lets one person at a time prove an address, also when two confirm together", async () => {
  await db`insert into user_emails (user_id, kind, address) values (${id.unknown}, 'personal', 'shared@home.test'), (${id["never-sent"]}, 'personal', 'shared@home.test')`;
  const tries = await Promise.allSettled([id.unknown, id["never-sent"]].map((u) => db`update user_emails set verified_at = now() where user_id = ${u} and address = 'shared@home.test'`));
  expect(tries.map((t) => t.status).sort()).toEqual(["fulfilled", "rejected"]);
});
