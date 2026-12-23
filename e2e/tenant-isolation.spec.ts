/**
 * School data isolation inside PostgreSQL. The first half talks to the database directly as the website's own restricted role,
 * the second half goes through the website. Run the app under test with the same role: see docs/TENANT_ISOLATION.md.
 */
import { expect, test, type APIRequestContext } from "@playwright/test";
import { createHash, createHmac, randomBytes } from "node:crypto";
import postgres from "postgres";
import { onlineSchool, type OnlineSchool } from "./online-school";
import { db, today } from "./test-school";

const url = process.env.APP_DATABASE_URL ?? "";
test.skip(!url, "Set APP_DATABASE_URL to a connection as schoolpay_app without BYPASSRLS.");
test.describe.configure({ mode: "serial" });

const hash = (t: string) => createHash("sha256").update(t).digest("hex");
/** One connection only, so every test also proves that nothing stays behind on it. */
const app = postgres(url || "postgres://localhost/none", { max: 1, onnotice: () => {} });
type Tx = postgres.TransactionSql;
const as = <T>(enter: string, fn: (tx: Tx) => Promise<T>) => app.begin(async (tx) => { await tx.unsafe(enter); return fn(tx); }) as Promise<T>;
const token = async (userId: number, hours = 1) => {
  const t = randomBytes(32).toString("hex");
  await db`insert into sessions (id, user_id, expires_at) values (${hash(t)}, ${userId}, now() + make_interval(hours => ${hours}))`;
  return t;
};
const session = (t: string) => `select app_enter_session('${hash(t)}')`;

let a: OnlineSchool, b: OnlineSchool, tokens: Record<"adminA" | "adminB" | "accountantA" | "parentA" | "studentA" | "teacherA" | "platform", string>;
let invA: { id: number; no: string }, invB: { id: number; no: string }, otherChild: number, otherInvoice: number, receiptB: string, proofB: string;

test.beforeAll(async () => {
  a = await onlineSchool("iso-a"); b = await onlineSchool("iso-b");
  [invA, invB] = [await a.invoice(1000), await b.invoice(2000)];
  otherChild = await a.addStudent("Zara", "5A", 2);
  [{ id: otherInvoice }] = await db<{ id: number }[]>`insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount, status) values (${a.id}, ${otherChild}, ${`${invA.no}-Z`}, 'Period 1', ${today}, ${today}, 700, 'unpaid') returning id`;
  for (const [s, inv] of [[a, invA], [b, invB]] as const) {
    receiptB = `RCP-${s.run}`; proofB = `pi_${randomBytes(12).toString("hex")}`;
    await db`insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method, status) values (${s.id}, ${inv.id}, ${s.studentId}, ${receiptB}, 100, 'cash', 'completed')`;
    await db`insert into payment_intents (id, school_id, invoice_id, amount, gateway, created_by, mode, reference, method, status) values (${proofB}, ${s.id}, ${inv.id}, 100, 'Bank transfer', ${s.parent.id}, 'manual', ${proofB.slice(3)}, 'bank', 'processing')`;
    await db`insert into payment_proofs (intent_id, school_id, name, type, data) values (${proofB}, ${s.id}, 'slip.png', 'image/png', ${Buffer.from("89504e470d0a1a0a", "hex")})`;
    await db`update uploads set status = 'clean' where id = (select upload_id from payment_proofs where intent_id = ${proofB})`;
  }
  const teacher = await a.teacher("Iso Teacher", "5A");
  const [root] = await db<{ id: number }[]>`select id from users where role = 'super_admin' and status = 'active' order by id limit 1`;
  tokens = { adminA: await token(a.admin.id), adminB: await token(b.admin.id), accountantA: await token(a.accountant.id), parentA: await token(a.parent.id), studentA: await token(a.student.id), teacherA: await token(teacher.id), platform: await token(root.id) };
});
test.afterAll(async () => { await app.end(); });

const tables = () => db<{ name: string; school: boolean }[]>`select c.relname as name, exists (select 1 from pg_attribute x where x.attrelid = c.oid and x.attname = 'school_id' and not x.attisdropped) as school
  from pg_class c where c.relkind = 'r' and c.relnamespace = current_schema()::regnamespace and c.relname <> 'schema_migrations' order by 1`;

test("the role under test is really restricted, and every table has row security with a policy", async () => {
  const [me] = await app<{ who: string; bypass: boolean; super: boolean }[]>`select current_user as who, rolbypassrls as bypass, rolsuper as super from pg_roles where rolname = current_user`;
  expect(me).toEqual({ who: "schoolpay_app", bypass: false, super: false });
  const open = await db`select c.relname from pg_class c where c.relkind = 'r' and c.relnamespace = current_schema()::regnamespace and c.relname <> 'schema_migrations'
    and (not c.relrowsecurity or not exists (select 1 from pg_policy p where p.polrelid = c.oid))`;
  expect(open.map((r) => r.relname)).toEqual([]);
});

test("without a context, and with a wrong or expired session, no table returns a row or accepts one", async () => {
  const expired = await token(a.admin.id, -1);
  for (const enter of ["select 1", session("nonsense"), session(expired)]) await as(enter, async (tx) => {
    for (const t of await tables()) if (t.name !== "subscription_plans") expect((await tx`select 1 from ${tx(t.name)} limit 1`).length, `${t.name} after ${enter.slice(0, 30)}`).toBe(0);
  });
  await expect(app`insert into students (school_id, admission_no, full_name, gender, joined_on) values (${a.id}, 'X-1', 'No Context', 'male', ${today})`).rejects.toThrow(/row-level security/);
  await db`update users set status = 'disabled' where id = ${a.second.id}`;
  const gone = await token(a.second.id);
  expect((await as(session(gone), (tx) => tx`select 1 from students`)).length).toBe(0);
});

test("a school sees all of its own rows and none of any other school's, in every table", async () => {
  const all = await tables();
  for (const enter of [session(tokens.adminA), `select app_enter_school(${a.id})`]) await as(enter, async (tx) => {
    for (const t of all.filter((x) => x.school)) {
      const [n] = await tx<{ mine: number; others: number }[]>`select count(*) filter (where school_id = ${a.id})::int as mine, count(*) filter (where school_id is distinct from ${a.id})::int as others from ${tx(t.name)}`;
      const [real] = await db<{ mine: number }[]>`select count(*)::int as mine from ${db(t.name)} where school_id = ${a.id}`;
      expect({ table: t.name, ...n }).toEqual({ table: t.name, mine: real.mine, others: 0 });
    }
    // Rows that belong to a school through another record.
    const [n] = await tx<Record<string, number>[]>`select (select count(*) from schools)::int as schools, (select count(*) from invoice_lines)::int as lines, (select count(*) from sections)::int as sections, (select count(*) from exam_marks)::int as marks,
      (select count(*) from invoice_lines where invoice_id = ${invB.id})::int as other_lines, (select count(*) from sections where id = ${b.section["5A"]})::int as other_sections`;
    expect(n).toMatchObject({ schools: 1, lines: 1, sections: 1, other_lines: 0, other_sections: 0 });
  });
});

test("another school's records can't be changed, deleted, added or moved", async () => {
  await as(session(tokens.adminA), async (tx) => {
    expect((await tx`update students set full_name = 'Taken' where id = ${b.studentId}`).count).toBe(0);
    expect((await tx`update invoices set amount = 1 where id = ${invB.id}`).count).toBe(0);
    expect((await tx`update payment_intents set status = 'cancelled' where id = ${proofB}`).count).toBe(0);
    expect((await tx`delete from payment_proofs where intent_id = ${proofB}`).count).toBe(0);
    expect((await tx`delete from invoice_lines where invoice_id = ${invB.id}`).count).toBe(0);
  });
  const denied = (fn: (tx: Tx) => Promise<unknown>) => expect(as(session(tokens.adminA), fn)).rejects.toThrow(/row-level security/);
  await denied((tx) => tx`insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount) values (${b.id}, ${b.studentId}, 'INV-FORGED', 'x', ${today}, ${today}, 5)`);
  await denied((tx) => tx`insert into invoice_lines (invoice_id, description, amount) values (${invB.id}, 'Forged', 5)`);
  await denied((tx) => tx`insert into notifications (user_id, title) values (${b.parent.id}, 'Forged')`);
  await denied((tx) => tx`update guardians set school_id = ${b.id} where id = ${a.guardianId}`);
  expect((await db`select amount from invoices where id = ${invB.id}`)[0].amount).toBe(2000);
});

test("families reach only their own child and money, and never the school's books", async () => {
  for (const who of ["parentA", "studentA"] as const) await as(session(tokens[who]), async (tx) => {
    const [n] = await tx<Record<string, number[] | number>[]>`select (select array_agg(id) from students) as students, (select array_agg(id order by id) from invoices) as invoices, (select count(*)::int from cash_book) as books, (select count(*)::int from finance_events) as events,
      (select count(*)::int from guardians) as guardians, (select count(*)::int from payment_proofs) as proofs`;
    expect(n, who).toEqual({ students: [a.studentId], invoices: [invA.id], books: 0, events: 0, guardians: 1, proofs: 1 });
    expect((await tx`update invoices set paid = amount where id = ${otherInvoice}`).count).toBe(0);
  });
});

test("one connection carries nothing from one request to the next, even after an error", async () => {
  await as(session(tokens.adminA), (tx) => tx`select 1 from students`);
  expect((await app`select 1 from students`).length).toBe(0);
  await as(session(tokens.adminA), (tx) => tx`select 1/0`).catch(() => {});
  expect((await app`select 1 from students`).length).toBe(0);
  expect((await app`select current_setting('app.school_id', true) as s`)[0].s || "").toBe("");
  const seen = await as(session(tokens.adminB), (tx) => tx<{ school_id: number }[]>`select distinct school_id from students`);
  expect(seen.map((r) => r.school_id)).toEqual([b.id]);
});

test("the platform, sign-in, website and worker scopes reach only what they need", async () => {
  const reach = (enter: string) => as(enter, async (tx) => {
    const seen: string[] = [];
    for (const t of await tables()) if ((await tx`select 1 from ${tx(t.name)} limit 1`).length) seen.push(t.name);
    return seen;
  });
  const personal = ["students", "guardians", "learners", "invoices", "invoice_lines", "payments", "payment_proofs", "payment_accounts", "exam_marks", "attendance", "cash_book", "employees", "payslips", "application_files", "messages", "ai_messages"];
  const platform = await reach(session(tokens.platform));
  expect(platform).toEqual(expect.arrayContaining(["schools", "subscriptions", "users", "audit_log"]));
  for (const scope of ["auth", "public", "worker"]) for (const t of await reach(`select app_enter_scope('${scope}')`)) expect(personal, `${scope} reads ${t}`).not.toContain(t);
  for (const t of platform) expect(personal, `platform reads ${t}`).not.toContain(t);
  expect(await reach("select app_enter_scope('public')")).not.toContain("users");
  await expect(app`select app_enter_scope('owner')`).rejects.toThrow(/Unknown database scope/);
  // Counts for the tenant list come from a function, and a school can't ask about another school.
  expect((await as(session(tokens.platform), (tx) => tx`select students from school_counts(${b.id})`))[0].students).toBe(1);
  expect((await as(session(tokens.adminA), (tx) => tx`select * from school_counts(${b.id})`)).length).toBe(0);
});

// ── Through the website ─────────────────────────────────────────────
const get = (request: APIRequestContext, who: string, path: string) => request.get(path, { headers: { cookie: `sp_session=${who}` }, maxRedirects: 0 });

test("pages, downloads and exports stay inside the school and the role", async ({ request }) => {
  const own = await get(request, tokens.adminB, `/admin/students/${b.studentId}`);
  expect(own.status()).toBe(200);
  expect(await own.text()).toContain("Ali Tester");
  for (const p of [`/admin/students/${b.studentId}`, `/invoices/${invB.no}`, `/receipts/${receiptB}`]) {
    const r = await get(request, tokens.adminA, p);
    expect(r.status() < 300 && (await r.text()).includes("Ali Tester"), p).toBe(false);
  }
  const proof = `/accountant/reconciliation/proof/${proofB}`, accountantB = await token(b.accountant.id);
  const file = await get(request, accountantB, proof);
  expect([file.status(), file.headers()["content-type"]]).toEqual([200, "image/png"]);
  for (const who of [tokens.accountantA, tokens.parentA, tokens.teacherA]) expect((await get(request, who, proof)).status()).not.toBe(200);
  const csv = await get(request, tokens.accountantA, "/accountant/fees/export");
  expect(csv.status()).toBe(200);
  const text = await csv.text();
  expect(text).toContain(invA.no);
  expect(text).not.toContain(invB.no);
  for (const who of [tokens.teacherA, tokens.parentA]) expect((await get(request, who, "/accountant/fees/export")).status()).not.toBe(200);
});

test("requests from two schools at the same time never mix", async ({ request }) => {
  // As many downloads as one server process lets wait; one more would be told to come back (docs/CAPACITY.md).
  const rounds = Array.from({ length: 20 }, (_, i) => (i % 2 ? { who: tokens.accountantA, mine: invA.no, not: invB.no } : { who: tokens.adminB, mine: invB.no, not: invA.no }));
  for (const [r, x] of await Promise.all(rounds.map(async (x) => [await (await get(request, x.who, "/accountant/fees/export")).text(), x] as const))) {
    expect(r).toContain(x.mine);
    expect(r).not.toContain(x.not);
  }
});

test("a signed callback settles only the attempt it names, in that attempt's school", async ({ request }) => {
  const id = `pi_${randomBytes(12).toString("hex")}`, inv = await b.invoice(900), secret = process.env.PAYMENT_WEBHOOK_SECRET_JAZZCASH ?? "whsec_e2e_jazzcash";
  await db`insert into payment_intents (id, school_id, invoice_id, amount, gateway, created_by, mode, reference, method, status, expires_at) values (${id}, ${b.id}, ${inv.id}, 900, 'JazzCash', ${b.parent.id}, 'demo', ${id.slice(3)}, 'MWALLET', 'created', now() + interval '1 hour')`;
  const send = (raw: string, key: string) => {
    const t = Math.floor(Date.now() / 1000), sig = createHmac("sha256", key).update(`${t}.${raw}`).digest("hex");
    return request.post("/api/payments/webhook/jazzcash", { data: raw, headers: { "content-type": "application/json", "x-schoolpay-signature": `t=${t},v1=${sig}` } });
  };
  const raw = JSON.stringify({ event_id: `evt_${id}`, intent_id: id, status: "succeeded", amount: 900, provider_ref: `ref_${id.slice(3, 11)}` });
  expect((await send(raw, "wrong")).status()).toBeGreaterThanOrEqual(400);
  expect((await b.state(inv.id)).payments).toHaveLength(0);
  for (let i = 0; i < 2; i++) expect((await send(raw, secret)).status()).toBe(200);
  expect((await b.state(inv.id)).payments.map((p) => p.amount)).toEqual([900]);
  expect((await a.state(invA.id)).payments).toHaveLength(1);
});

test("jobs finish their work for each school, and platform pages still open", async ({ request }) => {
  const auth = { authorization: `Bearer ${process.env.CRON_SECRET ?? "e2e-cron-secret"}` };
  for (const job of ["notifications", "subscriptions", "payments"]) {
    const r = await request.get(`/api/cron/${job}`, { headers: auth });
    expect(r.status(), `${job}: ${await r.text()}`).toBe(200);
  }
  for (const p of ["/platform", "/platform/schools", `/platform/schools/${a.id}`, "/platform/audit", "/platform/billing"]) expect((await get(request, tokens.platform, p)).status(), p).toBe(200);
  expect((await get(request, tokens.platform, `/admin/students/${a.studentId}`)).status()).not.toBe(200);
});
