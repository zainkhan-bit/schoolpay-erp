/** Everyday work of the offices, from the form to the stored result: buses and trips, expenses, discounts, exams, new logins and staff check-in. */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { signIn, trackErrors } from "./helpers";
import { db, testSchool, today, type TestSchool } from "./test-school";

test.describe.configure({ mode: "serial" });
let s: TestSchool, admin: Page, errors: string[], parent: { id: number }, child: number, sibling: number;

const open = async (browser: Browser, email: string, password?: string) => {
  const page = await (await browser.newContext()).newPage();
  trackErrors(page);
  await signIn(page, email, password);
  return page;
};
const press = async (page: Page, name: string | RegExp, url: RegExp) => {
  await Promise.all([page.waitForURL(url), page.locator("main").getByRole("button", { name, exact: typeof name === "string" }).first().click()]);
};
const told = async (title: string) => (await db<{ n: number }[]>`select count(*)::int as n from notifications where user_id = ${parent.id} and title = ${title}`)[0].n;

test.beforeAll(async ({ browser }) => {
  s = await testSchool("daily", [[4, ["A"], 30]]);
  parent = await s.user("Bus Family", "parent");
  const [g] = await db<{ id: number }[]>`insert into guardians (school_id, name, relationship, phone, user_id) values (${s.id}, 'Bus Family', 'Father', '+92 300 5550009', ${parent.id}) returning id`;
  child = await s.addStudent("Rider", "4A", 1);
  sibling = await s.addStudent("Second", "4A", 2);
  await db`update students set guardian_id = ${g.id} where id in (${child}, ${sibling})`;
  await db`insert into campuses (school_id, name, code, address, phone, is_main) values (${s.id}, 'Main', 'MAIN', 'Street 1', '051 1234567', true)`;
  admin = await (await browser.newContext()).newPage();
  errors = trackErrors(admin);
  await signIn(admin, s.admin.email);
});
test.afterAll(() => expect(errors).toEqual([]));

test("a route, its stops and a bus", async () => {
  await admin.goto("/transport/routes?new=1");
  await admin.fill("#code", "r-9"); await admin.fill("#name", "North route"); await admin.fill("#monthly_fee", "3000");
  await press(admin, "Save route", /saved=1/);
  for (const [name, time] of [["Sector One", "07:00"], ["Sector Two", "07:20"]]) {
    await admin.fill("#stop_name", name); await admin.fill("#pickup_time", time);
    await Promise.all([admin.waitForResponse((r) => r.request().method() === "POST"), admin.getByRole("button", { name: "Add stop" }).click()]);
    await expect(admin.locator("main")).toContainText(name);
  }
  // A stop earlier than the one before it is refused.
  await admin.fill("#stop_name", "Too early"); await admin.fill("#pickup_time", "06:00");
  await press(admin, "Add stop", /error=order/);
  await admin.getByRole("button", { name: "Move Sector Two up" }).click();
  await admin.waitForURL(/reordered=1/);
  const stops = await db`select st.name, to_char(st.pickup_time, 'HH24:MI') as at from route_stops st join routes r on r.id = st.route_id where r.school_id = ${s.id} order by st.sort`;
  expect(stops.map((x) => [x.name, x.at])).toEqual([["Sector Two", "07:00"], ["Sector One", "07:20"]]);

  await admin.goto("/transport/vehicles?new=1");
  const bus = { reg_no: "LEA-21-9001", capacity: "4", driver_name: "Akbar Driver", driver_phone: "+92 300 1112223", driver_license: "LIC-9001", license_expiry: "2020-01-01" };
  for (const [k, v] of Object.entries(bus)) await admin.fill(`#${k}`, v);
  await admin.selectOption("#route_id", { index: 1 });
  await press(admin, "Save vehicle", /error=expired/);
  for (const [k, v] of Object.entries({ ...bus, license_expiry: "" })) await admin.fill(`#${k}`, v);
  await admin.selectOption("#route_id", { index: 1 });
  await press(admin, "Save vehicle", /vehicles\?saved=1/);
  expect(await db`select reg_no, capacity from vehicles where school_id = ${s.id}`).toHaveLength(1);
});

test("a child rides: consent, places, boarding, and nobody is left on the bus", async () => {
  const assign = async (name: string, url: RegExp, boxes: string[]) => {
    await admin.goto("/transport/assignments");
    await admin.fill("[name=student]", `T-${name} · ${name} Tester`);
    for (const b of boxes) await admin.check(`[name=${b}]`);
    await press(admin, "Assign student", url);
  };
  await assign("Rider", /error=consent/, []);
  await assign("Rider", /assigned=1/, ["consent"]);
  expect(await told("Transport assigned")).toBe(1);
  await db`update vehicles set capacity = 1 where school_id = ${s.id}`;
  await assign("Second", /error=capacity/, ["consent"]);
  await assign("Second", /assigned=1/, ["consent", "override"]);

  await admin.goto("/transport/trips");
  await press(admin, "Schedule today’s trips", /scheduled=2/);
  await press(admin, "Schedule today’s trips", /scheduled=0/);
  const [{ id: trip, day }] = await db<{ id: number; day: string }[]>`select id, trip_date::text as day from trips where school_id = ${s.id} and direction = 'drop'`;
  expect(day).toBe(today);
  await admin.goto(`/transport/trips?trip=${trip}`);
  await Promise.all([admin.waitForResponse((r) => r.request().method() === "POST"), admin.getByRole("button", { name: "Start trip" }).click()]);
  await expect(admin.getByRole("button", { name: "Complete trip" })).toBeVisible();
  await admin.selectOption(`[name=b_${child}]`, "boarded"); await admin.selectOption(`[name=b_${sibling}]`, "absent");
  await press(admin, "Save trip", /saved=1/);
  expect(await told("Boarded the bus")).toBe(1);
  await press(admin, "Complete trip", /error=not_dropped&n=1/);
  await admin.fill("#description", "Heavy traffic, 15 minutes late");
  await press(admin, "Report incident", /reported=1/);
  expect(await told("Bus delayed")).toBe(1);
  await admin.selectOption(`[name=b_${child}]`, "dropped");
  await press(admin, "Save trip", /saved=1/);
  await press(admin, "Complete trip", /completed=1/);
  expect((await db`select status from trips where id = ${trip}`)[0].status).toBe("completed");
  expect((await db`select kind, status from trip_incidents where school_id = ${s.id}`)[0]).toEqual({ kind: "delay", status: "open" });
});

test("an expense goes from the form to the cash book, or back with a reason", async () => {
  for (const [vendor, amount] of [["Paper House", "1200"], ["Wrong Shop", "800"]]) {
    await admin.goto("/accountant/expenses");
    await admin.fill("#vendor", vendor); await admin.fill("#amount", amount); await admin.selectOption("#method", "cash");
    await press(admin, "Submit expense", /submitted=/);
  }
  const rows = await db<{ id: number; vendor: string; status: string; day: string }[]>`select id, vendor, status, spent_on::text as day from expenses where school_id = ${s.id} order by id`;
  expect(rows.map((r) => [r.vendor, r.status, r.day])).toEqual([["Paper House", "pending", today], ["Wrong Shop", "pending", today]]);
  const row = (vendor: string) => admin.locator("main li").filter({ hasText: vendor }).locator("form");
  const decide = async (vendor: string, button: string, note: string, url: RegExp) => {
    const form = row(vendor);
    if (note) await form.getByLabel("Decision note").fill(note);
    await Promise.all([admin.waitForURL(url), form.getByRole("button", { name: button }).click()]);
  };
  await db`update expenses set status = 'approved' where id = ${rows[0].id}`;
  await admin.goto("/accountant/expenses");
  await decide("Wrong Shop", "Reject", "", /error=note/);
  await decide("Wrong Shop", "Reject", "Not for the school", /rejected=/);
  await press(admin, "Pay", /paid=/);
  expect((await db`select status, decision_note from expenses where id = ${rows[1].id}`)[0]).toEqual({ status: "rejected", decision_note: "Not for the school" });
  expect(await db`select amount, account, entry_date::text as day from cash_book where school_id = ${s.id}`).toEqual([{ amount: 1200, account: "cash", day: today }]);
});

test("a large discount waits for the school admin", async ({ browser }) => {
  const u = await s.user("Fee Clerk", "accountant"), clerk = await open(browser, u.email);
  const ask = async (percent: string) => {
    await clerk.goto("/accountant/concessions");
    await clerk.fill("[name=student]", "T-Rider · Rider Tester"); await clerk.fill("#percent", percent); await clerk.fill("#reason", "Brother in Grade 4");
    await Promise.all([clerk.waitForResponse((r) => r.request().method() === "POST"), clerk.getByRole("button", { name: "Save concession" }).click()]);
    await clerk.waitForURL(/concessions\?/);
  };
  await ask("10"); await ask("60");
  const states = () => db`select percent, status from concessions where school_id = ${s.id} order by percent`.then((r) => r.map((x) => [x.percent, x.status]));
  expect(await states()).toEqual([[10, "approved"], [60, "pending"]]);
  await expect(clerk.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await admin.goto("/accountant/concessions");
  await Promise.all([admin.waitForResponse((r) => r.request().method() === "POST"), admin.getByRole("button", { name: "Approve" }).click()]);
  await expect(admin.getByRole("button", { name: "Approve" })).toHaveCount(0);
  expect(await states()).toEqual([[10, "approved"], [60, "approved"]]);
  await clerk.context().close();
});

test("a new exam comes with a blank sheet for every student and subject", async () => {
  await admin.goto("/admin/exams");
  await admin.fill("#name", "Monthly test"); await admin.fill("#starts_on", today); await admin.fill("#ends_on", "2020-01-01"); await admin.fill("#max_marks", "50");
  await press(admin, "Create exam", /error=exam/);
  await admin.fill("#name", "Monthly test"); await admin.fill("#starts_on", today); await admin.fill("#ends_on", today); await admin.fill("#max_marks", "50");
  await press(admin, "Create exam", /created=1/);
  const [r] = await db`select count(*)::int as n, min(m.max_marks)::int as max from exam_marks m join exams e on e.id = m.exam_id where e.school_id = ${s.id} and e.name = 'Monthly test'`;
  expect(r).toEqual({ n: 4, max: 50 });
});

test("a login made by the admin works at once and only with its own role", async ({ browser }) => {
  const email = `${s.run}-librarian@e2e.test`;
  const fill = async (password: string) => {
    await admin.goto("/admin/users/new");
    await admin.fill("[name=name]", "Lib Rarian"); await admin.fill("[name=email]", email);
    await admin.selectOption("#role", "librarian"); await admin.selectOption("#status", "active");
    await admin.fill("[name=password]", password);
  };
  await fill("Reading#2026");
  await press(admin, "Create account", /created=/);
  await fill("Reading#2026");
  await press(admin, "Create account", /error=email_taken/);
  const page = await open(browser, email, "Reading#2026");
  await page.goto("/library/issue");
  await expect(page).toHaveURL(/library\/issue/);
  await page.goto("/accountant/expenses");
  await expect(page).not.toHaveURL(/accountant/);
  await page.context().close();
});

test("a full plan storage stops staff attachments, not the ticket", async () => {
  const [plan] = await db<{ id: number }[]>`insert into subscription_plans (name, price_monthly, max_students, max_campuses, max_storage_mb, features, is_active) values (${s.run}, 1, 500, 5, 100, '{}', false) returning id`;
  await db`update subscriptions set plan_id = ${plan.id} where school_id = ${s.id}`;
  await db`insert into uploads (school_id, kind, file_name, size, sha256) values (${s.id}, 'admission', 'big.pdf', ${100 * 1048576}, 'x')`;
  await admin.goto("/admin/billing");
  await expect(admin.getByLabel("Plan usage")).toContainText("100 / 100");
  await admin.goto("/admin/uploads");
  await expect(admin.locator("main")).toContainText("Your plan’s storage of 100 MB is full");
  const send = async (file: boolean) => {
    await admin.goto("/support/new");
    await admin.selectOption("[name=category]", { index: 1 });
    await admin.fill("[name=subject]", "Printer question"); await admin.fill("[name=body]", "The voucher does not fit on the page.");
    if (file) await admin.setInputFiles("[name=attachment]", { name: "page.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
    await admin.locator("main form").filter({ has: admin.locator("[name=subject]") }).locator("button[type=submit], button:not([type])").first().click();
  };
  await send(true);
  await admin.waitForURL(/error=storage/);
  await expect(admin.locator("main")).toContainText("Your plan’s storage is full");
  await send(false);
  await admin.waitForURL(/created=1/);
});

test("staff check in and out with the school's code, on the school's clock", async ({ browser }) => {
  const t = await s.teacher("Scan Teacher"), page = await open(browser, t.email);
  await admin.goto("/hr/attendance/qr");
  await press(admin, "Generate QR session", /show=/);
  const [q] = await db<{ id: number; code: string }[]>`select id, code from qr_sessions where school_id = ${s.id} and status = 'active'`;
  const scan = async (code: string, url: RegExp) => { await page.goto(`/my-attendance/scan?code=${code}`); await page.fill("#code", code); await press(page, "Confirm attendance", url); };
  await scan("not-a-code", /error=invalid/);
  await scan(q.code, /checked_in=1/);
  const [a] = await db<{ day: string; late: boolean; status: string; minutes: number }[]>`select on_date::text as day, status, check_in > '08:15' as late,
    abs(extract(epoch from (now() at time zone 'Asia/Karachi') - (on_date + check_in))) / 60 as minutes from staff_attendance where employee_id = ${t.employee}`;
  expect(a.day).toBe(today);
  expect(Number(a.minutes)).toBeLessThan(5);
  expect(a.status).toBe(a.late ? "late" : "present");
  await scan(q.code, /checked_out=1/);
  await scan(q.code, /error=done/);
  // A new code ends the old one.
  await admin.goto("/hr/attendance/qr");
  await press(admin, "Generate QR session", /show=/);
  await scan(q.code, /error=expired/);
  await page.context().close();
});
