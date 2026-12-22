import { expect, type Page } from "@playwright/test";
import { signIn } from "./helpers";
import { addDays, db, testSchool, today } from "./test-school";

/** Set by `npm run payments:simulator -- --env`. The online payment specs need the simulator running next to the app. */
export const SIMULATOR = process.env.PAYMENTS_SIMULATOR_ORIGIN ?? "";

/** Simulator accounts exist for school IDs 990001 to 990060. Odd ones can refund through the API, even ones only by hand. */
async function freeId(odd: boolean) {
  const rows = await db<{ id: number }[]>`select g as id from generate_series(990001, 990060) g where g % 2 = ${odd ? 1 : 0} and not exists (select 1 from schools where id = g) order by g limit 1`;
  if (!rows.length) throw new Error("All simulator schools are used. Remove schools 990001 to 990060 from the test database.");
  return rows[0].id;
}

export type Attempt = { id: string; status: string; reference: string; amount: number; payment_id: number | null; provider_ref: string | null; confirmed_amount: number | null; settled_on: string | null };

/** A school with a sandbox JazzCash account, one student, a parent login, a student login and helpers for its bills. */
export async function onlineSchool(tag: string, opts: { odd?: boolean; connected?: boolean } = {}) {
  const school = await testSchool(tag, [[5, ["A"], 30]], { id: await freeId(opts.odd ?? true) });
  const studentId = await school.addStudent("Ali", "5A", 1);
  const parent = await school.user("Sana Parent", "parent"), student = await school.user("Ali Student", "student"), accountant = await school.user("Amna Accounts", "accountant"), second = await school.user("Bilal Accounts", "accountant");
  const [g] = await db<{ id: number }[]>`insert into guardians (school_id, user_id, name, phone) values (${school.id}, ${parent.id}, 'Sana Parent', '03001234567') returning id`;
  await db`update students set guardian_id = ${g.id}, user_id = ${student.id} where id = ${studentId}`;
  if (opts.connected !== false) await db`insert into payment_gateways (school_id, provider, mode, merchant_id, enabled, status) values (${school.id}, 'JazzCash', 'test', ${`SIM${school.id}`}, true, 'connected')`;
  let n = 0;
  const invoice = async (amount: number) => {
    const no = `INV-${school.id}-${Date.now().toString(36)}${++n}`.toUpperCase();
    const [i] = await db<{ id: number }[]>`insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount, status) values (${school.id}, ${studentId}, ${no}, ${`Period ${n}`}, ${today}, ${addDays(today, 10 + n)}, ${amount}, 'unpaid') returning id`;
    await db`insert into invoice_lines (invoice_id, description, amount) values (${i.id}, 'Tuition fee', ${amount})`;
    return { id: i.id, no };
  };
  const state = async (invoiceId: number) => {
    const [i] = await db<{ status: string; paid: number }[]>`select status, paid from invoices where id = ${invoiceId}`;
    const payments = await db<{ id: number; amount: number; receipt_no: string; status: string; online_key: string | null; reference: string }[]>`select id, amount, receipt_no, status, online_key, reference from payments where invoice_id = ${invoiceId} order by id`;
    const attempts = await db<Attempt[]>`select id, status, reference, amount, payment_id, provider_ref, confirmed_amount, settled_on::text from payment_intents where invoice_id = ${invoiceId} order by created_at, id`;
    return { ...i, payments, attempts };
  };
  /** Money in minus money out in the bank side of this school's cash book. */
  const ledger = async () => Number((await db<{ net: number }[]>`select coalesce(sum(case direction when 'in' then amount else -amount end), 0) as net from cash_book where school_id = ${school.id} and account = 'bank'`)[0].net);
  const exceptions = () => db<{ id: number; kind: string; amount: number | null; status: string; reference: string; reason: string; resolution: string }[]>`select id, kind, amount, status, reference, reason, resolution from payment_exceptions where school_id = ${school.id} order by id`;
  return { ...school, merchant: `SIM${school.id}`, studentId, guardianId: g.id, parent, student, accountant, second, invoice, state, ledger, exceptions };
}
export type OnlineSchool = Awaited<ReturnType<typeof onlineSchool>>;

/** Test controls of the simulator. */
export const sim = async <T = Record<string, unknown>>(path: "order" | "notify" | "down", body: object): Promise<T> =>
  (await fetch(`${SIMULATOR}/sim/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<T>;

/** Starts a payment and stops on the simulator's hosted page. */
export async function openHostedPage(page: Page, invoiceNo: string, opts: { amount?: number; method?: string; portal?: "parent" | "student" } = {}) {
  await page.goto(`/${opts.portal ?? "parent"}/fees/pay/${invoiceNo}`);
  if (opts.amount) await page.fill("#amount", String(opts.amount));
  await page.selectOption("#gateway", `JazzCash|${opts.method ?? "MWALLET"}`);
  await page.click('button:has-text("Continue to payment")');
  await expect(page.getByRole("heading", { name: /^Pay PKR/ })).toBeVisible({ timeout: 30_000 });
  return page.locator('input[name="reference"]').inputValue();
}
export const signInAs = (page: Page, who: { email: string }) => signIn(page, who.email);
