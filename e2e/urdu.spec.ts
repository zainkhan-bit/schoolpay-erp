/** A parent who chose Urdu reads the whole family portal in Urdu. Names, subjects and other things the school typed stay as written. */
import { expect, test, type Page } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";
import { addDays, db, testSchool, today, type TestSchool } from "./test-school";


let s: TestSchool, page: Page, errors: string[], child: number, invoice: string;

test.beforeAll(async ({ browser }) => {
  s = await testSchool("urdu", [[4, ["A"], 30]]);
  const parent = await s.user("Urdu Family", "parent");
  const [g] = await db<{ id: number }[]>`insert into guardians (school_id, name, relationship, phone, user_id) values (${s.id}, 'Urdu Family', 'Father', '+92 300 5550019', ${parent.id}) returning id`;
  child = await s.addStudent("Hina", "4A", 1, [82, 74]);
  await db`update students set guardian_id = ${g.id} where id in (${child}, ${await s.addStudent("Omar", "4A", 2, [60, 71])})`;
  await db`update exams set status = 'published', published_at = now(), pass_percent = 40 where id = ${s.exam}`;
  invoice = `${s.run}-1`;
  await db`insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount, status) values (${s.id}, ${child}, ${invoice}, '12/2026', ${addDays(today, -40)}, ${addDays(today, -30)}, 5000, 'overdue')`;
  await db`insert into attendance (school_id, student_id, on_date, status, marked_at) values (${s.id}, ${child}, ${today}, 'late', now())`;
  await db`insert into student_leave (school_id, student_id, from_date, to_date, reason, status) values (${s.id}, ${child}, ${today}, ${today}, 'شادی', 'pending')`;
  page = await (await browser.newContext()).newPage();
  errors = trackErrors(page);
  await signIn(page, parent.email);
  await page.goto("/account/language");
  await page.getByRole("radio", { name: /Urdu/ }).check();
  await page.getByRole("button", { name: "Save preference" }).click();
  await expect(page.locator(".app-shell")).toHaveAttribute("lang", "ur");
});
test.afterAll(() => expect(errors).toEqual([]));

/** English words left on the page, without what the test school typed itself. */
const english = async () => {
  await expect(page.locator("main h1").last()).toBeVisible();
  const text = await page.locator("main").innerText();
  const own = /\bSP[A-Z0-9-]*\d[A-Z0-9-]*|MAIN CAMPUS|Main campus|\bUF\b|Test urdu\S*|urdu-\S+|T-\w+|Hina|Omar|Tester|Urdu Family|Mathematics|English|Grade \d+|Final Examination|PKR|PDF|JPG|PNG|MB|\bAM\b|\bPM\b|\d+[AB]\b|\bA\+?|\bB\b|\bC\b|\bD\b/g;
  return [...new Set(text.replace(own, " ").match(/[A-Za-z][A-Za-z’']+/g) ?? [])];
};

for (const [name, path] of [["home", ""], ["child", "/child"], ["attendance", "/attendance"], ["results", "/results"], ["bus", "/transport"], ["fees", "/fees"]]) {
  test(`${name} is in Urdu`, async () => {
    await page.goto(`/parent${path}${path ? `?child=${child}` : ""}`);
    await expect(page.locator("main h1")).toBeVisible();
    expect.soft(await english()).toEqual([]);
  });
}

test("messages, bus and payment are in Urdu too", async () => {
  await page.goto(`/parent/attendance?child=${child}&error=range`);
  await expect(page.locator("main")).toContainText("آخری دن پہلے دن سے پہلے نہیں ہو سکتا۔");
  const [r] = await db<{ id: number }[]>`insert into routes (school_id, code, name) values (${s.id}, '9', '—') returning id`;
  const [stop] = await db<{ id: number }[]>`insert into route_stops (route_id, name, sort, pickup_time) values (${r.id}, '—', 1, '07:00') returning id`;
  await db`insert into transport_assignments (student_id, route_id, stop_id, starts_on, consent) values (${child}, ${r.id}, ${stop.id}, ${today}, false)`;
  await page.goto(`/parent/transport?child=${child}`);
  expect.soft(await english()).toEqual([]);
  await db`insert into payment_accounts (school_id, kind, provider, environment, state, check_state, label, details) values (${s.id}, 'bank', 'bank', 'manual', 'enabled', 'ok', 'بینک ٹرانسفر', ${db.json({ bank: "بینک", title: "اسکول", number: "123456789" })})`;
  await page.goto(`/parent/fees/pay/${invoice}`);
  expect.soft(await english()).toEqual([]);
  await Promise.all([page.waitForURL(/transfer\?intent=/), page.getByRole("button", { name: "ادائیگی پر جائیں" }).click()]);
  expect.soft(await english()).toEqual([]);
  await page.fill("#reference", "987654321");
  await Promise.all([page.waitForURL(/pending\?/), page.getByRole("button", { name: "میں نے رقم بھیج دی ہے" }).click()]);
  expect.soft(await english()).toEqual([]);
});
