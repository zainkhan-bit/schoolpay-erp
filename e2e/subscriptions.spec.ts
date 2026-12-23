/** What a school owes SchoolPay: one consistent invoice per renewal, applied once, whatever else is waiting. */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { signIn } from "./helpers";
import { addDays, db, testSchool, type TestSchool } from "./test-school";

test.describe.configure({ mode: "serial" });
const cron = (request: APIRequestContext) => request.get("/api/cron/subscriptions", { headers: { authorization: "Bearer e2e-cron-secret" } });
type Invoice = { id: number; invoice_no: string; kind: string; status: string; amount: number; plan_id: number; plan_name: string; billing_cycle: string; months: number; period_start: string | null; period_end: string | null; void_reason: string; due_on: string };
const invoices = (school: TestSchool) => db<Invoice[]>`select id, invoice_no, kind, status, amount, plan_id, plan_name, billing_cycle, months, period_start::text, period_end::text, void_reason, due_on::text from platform_invoices where school_id = ${school.id} order by id`;
const subscription = async (school: TestSchool) => (await db<{ plan_id: number; status: string; renews_on: string; amount: number; billing_cycle: string; pending_plan_id: number | null }[]>`select plan_id, status, renews_on::text, amount, billing_cycle, pending_plan_id from subscriptions where school_id = ${school.id}`)[0];
const plans = () => db<{ id: number; name: string; price_monthly: number; price_yearly: number | null }[]>`select id, name, price_monthly, price_yearly from subscription_plans where price_monthly > 0 order by price_monthly`;
/** The database's own calendar, which the billing job uses. */
const plusMonths = async (day: string, months: number) => (await db<{ d: string }[]>`select (${day}::date + make_interval(months => ${months}))::date::text as d`)[0].d;
const serverToday = async () => (await db<{ d: string }[]>`select current_date::text as d`)[0].d;

async function school(tag: string, over: { status?: string; renews: number; cycle?: string; plan?: number }) {
  const s = await testSchool(tag, [[5, ["A"], 30]]), list = await plans(), day = await serverToday();
  await db`update subscriptions set plan_id = ${list[over.plan ?? 0].id}, status = ${over.status ?? "active"}, billing_cycle = ${over.cycle ?? "monthly"}, renews_on = ${addDays(day, over.renews)}, amount = 1 where school_id = ${s.id}`;
  await db`update schools set plan_id = ${list[over.plan ?? 0].id} where id = ${s.id}`;
  return s;
}
async function settle(page: Page, s: TestSchool, invoiceNo: string, reference: string) {
  await page.goto(`/platform/billing?school=${s.id}`);
  const row = page.getByRole("row", { name: new RegExp(invoiceNo) });
  await row.getByRole("textbox", { name: /Settlement reference/ }).fill(reference);
  await row.getByRole("button", { name: "Record settlement" }).click();
  await page.waitForURL(/invoice=paid|error=/);
}

test("billing runs at the same time issue one renewal per school, each with its own number", async ({ request }) => {
  const made = await Promise.all([0, 1, 2, 3].map((i) => school(`renew-${i}`, { renews: 5, cycle: i % 2 ? "yearly" : "monthly" })));
  const list = await plans();
  for (const r of await Promise.all(Array.from({ length: 8 }, () => cron(request)))) expect(r.status()).toBe(200);
  const seen: string[] = [];
  for (const [i, s] of made.entries()) {
    const [inv, ...rest] = await invoices(s), sub = await subscription(s), months = i % 2 ? 12 : 1;
    expect(rest).toEqual([]);
    expect(inv).toMatchObject({ kind: "renewal", status: "open", plan_id: list[0].id, plan_name: list[0].name, billing_cycle: i % 2 ? "yearly" : "monthly", months, due_on: sub.renews_on,
      amount: i % 2 ? list[0].price_yearly ?? list[0].price_monthly * 10 : list[0].price_monthly, period_start: addDays(sub.renews_on, 1), period_end: await plusMonths(sub.renews_on, months) });
    seen.push(inv.invoice_no);
  }
  expect(new Set(seen).size).toBe(4);
});

test("a renewal is for the current plan while an upgrade is waiting, and paying the upgrade replaces it", async ({ browser, request }) => {
  const s = await school("upgrade", { renews: 4 }), list = await plans(), target = list[1];
  const admin = await browser.newPage(), owner = await browser.newPage();
  await signIn(admin, s.admin.email);
  await admin.goto(`/admin/billing?plan=${target.id}`);
  await admin.locator("#plan_id").selectOption(String(target.id));
  await admin.locator('input[name="terms"]').check();
  await admin.getByRole("button", { name: "Review and confirm checkout" }).click();
  await admin.waitForURL(/done=SP-INV/);
  expect((await cron(request)).status()).toBe(200);
  const before = await subscription(s), [upgrade, renewal] = await invoices(s);
  expect(upgrade).toMatchObject({ kind: "upgrade", status: "open", plan_id: target.id, plan_name: target.name, amount: target.price_monthly, period_start: null });
  expect(renewal).toMatchObject({ kind: "renewal", status: "open", plan_id: list[0].id, plan_name: list[0].name, amount: list[0].price_monthly });
  expect(before).toMatchObject({ plan_id: list[0].id, pending_plan_id: target.id });

  // Paying the renewal keeps the current plan and leaves the request waiting.
  await signIn(owner, "super@schoolpay.pk");
  await settle(owner, s, renewal.invoice_no, `REN-${s.run}`);
  const renewed = await subscription(s);
  expect(renewed).toMatchObject({ plan_id: list[0].id, status: "active", pending_plan_id: target.id, amount: list[0].price_monthly, renews_on: await plusMonths(before.renews_on, 1) });

  // The next renewal is issued, then the upgrade is paid instead.
  await db`update subscriptions set renews_on = current_date + 3 where school_id = ${s.id}`;
  await cron(request);
  await settle(owner, s, upgrade.invoice_no, `UPG-${s.run}`);
  const after = await subscription(s), all = await invoices(s);
  expect(after).toMatchObject({ plan_id: target.id, status: "active", pending_plan_id: null, amount: target.price_monthly });
  expect(all.map((i) => [i.kind, i.status])).toEqual([["upgrade", "paid"], ["renewal", "paid"], ["renewal", "void"]]);
  expect(all[2].void_reason).toBe("Replaced by the plan change");
  expect(all[0]).toMatchObject({ period_start: addDays(await serverToday(), 4), period_end: after.renews_on });
  await admin.goto("/admin/billing");
  await expect(admin.getByRole("row", { name: new RegExp(upgrade.invoice_no) })).toContainText(target.name);
});

test("the same settlement is applied once, and a bank reference can’t settle two invoices", async ({ browser, request }) => {
  const s = await school("settle", { renews: 2 }), other = await school("settle-b", { renews: 2 });
  await cron(request);
  const [inv] = await invoices(s), [inv2] = await invoices(other), before = await subscription(s);
  const tabs = await Promise.all([browser.newContext(), browser.newContext()].map(async (c) => (await c).newPage()));
  for (const t of tabs) { await signIn(t, "super@schoolpay.pk"); await t.goto(`/platform/billing?school=${s.id}`); }
  await Promise.all(tabs.map(async (t) => {
    const row = t.getByRole("row", { name: new RegExp(inv.invoice_no) });
    await row.getByRole("textbox", { name: /Settlement reference/ }).fill(`BANK-${s.run}`);
    await row.getByRole("button", { name: "Record settlement" }).click();
    await t.waitForURL(/invoice=paid|error=/);
  }));
  expect(tabs.filter((t) => t.url().includes("invoice=paid"))).toHaveLength(1);
  expect(await subscription(s)).toMatchObject({ status: "active", renews_on: await plusMonths(before.renews_on, 1) });
  await settle(tabs[0], other, inv2.invoice_no, `bank-${s.run}`);
  await expect(tabs[0].getByText(/already settled another invoice/)).toBeVisible();
  expect((await invoices(other))[0].status).toBe("open");
});

test("trial, renewal, overdue, grace, expiry and reactivation", async ({ browser, request }) => {
  const s = await school("life", { status: "trial", renews: 6 }), list = await plans(), owner = await browser.newPage();
  await signIn(owner, "super@schoolpay.pk");
  // A week before the trial ends the first invoice arrives; the trial goes on.
  await cron(request);
  const [first] = await invoices(s);
  expect(first).toMatchObject({ kind: "renewal", amount: list[0].price_monthly });
  expect((await subscription(s)).status).toBe("trial");
  await settle(owner, s, first.invoice_no, `LIFE1-${s.run}`);
  expect((await subscription(s)).status).toBe("active");

  // The next one isn't paid: overdue in the grace period, with no days given away when it is paid late.
  await db`update subscriptions set renews_on = current_date - 2 where school_id = ${s.id}`;
  await cron(request);
  await db`update platform_invoices set due_on = current_date - 2 where school_id = ${s.id} and status = 'open'`;
  await cron(request);
  const late = (await invoices(s))[1], day = await serverToday();
  expect(late.status).toBe("overdue");
  expect((await subscription(s)).status).toBe("past_due");
  await settle(owner, s, late.invoice_no, `LIFE2-${s.run}`);
  expect(await subscription(s)).toMatchObject({ status: "active", renews_on: await plusMonths(addDays(day, -2), 1) });

  // Not paid until long after the grace period: read-only, then a full new period from the day of payment.
  await db`update subscriptions set renews_on = current_date - 1 where school_id = ${s.id}`;
  await cron(request);
  await db`update subscriptions set renews_on = current_date - 60 where school_id = ${s.id}`;
  await cron(request);
  expect((await subscription(s)).status).toBe("expired");
  const waiting = (await invoices(s)).filter((i) => ["open", "overdue"].includes(i.status));
  expect(waiting).toHaveLength(1);
  await settle(owner, s, waiting[0].invoice_no, `LIFE3-${s.run}`);
  expect(await subscription(s)).toMatchObject({ status: "active", renews_on: await plusMonths(addDays(day, -1), 1) });
  expect((await invoices(s)).at(-1)).toMatchObject({ status: "paid", period_start: day });
  // Nothing the school owes SchoolPay ever appears among the fees families owe the school.
  const [{ n }] = await db<{ n: number }[]>`select count(*)::int as n from invoices where school_id = ${s.id}`;
  expect(n).toBe(0);
});
