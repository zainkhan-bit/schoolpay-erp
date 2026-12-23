/**
 * Production SaaS hardening: student identity and sign-in, account activation and suspension,
 * duplicate-payment protection, signed gateway webhooks, database financial integrity,
 * cross-school isolation at the database level, and subscription enforcement.
 */
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { createHmac } from "node:crypto";
import { PASSWORD, signIn } from "./helpers";

const sql = postgres(process.env.DATABASE_URL ?? "postgres://schoolpay:schoolpay@localhost/schoolpay", { onnotice: () => {}, max: 3 });
test.afterAll(async () => sql.end());

const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET_JAZZCASH ?? "whsec_e2e_jazzcash";
const sign = (body: string, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac("sha256", WEBHOOK_SECRET).update(`${t}.${body}`).digest("hex")}`;

async function signInWith(page: import("@playwright/test").Page, identifier: string, password = PASSWORD) {
  await page.goto("/login");
  await page.fill("#email", identifier);
  await page.fill("#password", password);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login") || u.search.includes("error")), page.click("button[type=submit]")]);
}

test("students sign in with their SchoolPay ID or school email; wrong IDs are refused", async ({ page }) => {
  const [s] = await sql<{ uid: string; address: string }[]>`
    select l.uid, i.value as address from users u join students s on s.user_id = u.id join learners l on l.id = s.learner_id
    join user_identities i on i.user_id = u.id where u.email = 'student@cedar.edu.pk'`;
  expect(s.uid).toMatch(/^\d{8}$/);
  expect(s.address).toBe(`${s.uid}@students.cedar.schoolpay.pk`);

  await signInWith(page, s.uid);
  await expect(page).toHaveURL(/\/student/);
  await page.context().clearCookies();

  await signInWith(page, s.address.toUpperCase());
  await expect(page).toHaveURL(/\/student/);
  await page.context().clearCookies();

  // One digit off fails the check digit and is refused like any unknown account.
  const typo = s.uid.slice(0, -1) + String((Number(s.uid.at(-1)) + 1) % 10);
  await signInWith(page, typo);
  await expect(page).toHaveURL(/error=invalid/);
});

test("admin creates a family account, the parent activates it and sees every child; suspension blocks sign-in", async ({ browser }) => {
  // A guardian with several children and no portal account yet.
  const [g] = await sql<{ id: number; student_id: number; children: number }[]>`
    select g.id, min(s.id) as student_id, count(*)::int as children from guardians g join students s on s.guardian_id = g.id
    where g.school_id = 1 and g.user_id is null and s.status = 'active' group by g.id having count(*) >= 2 order by g.id limit 1`;
  const admin = await browser.newPage();
  const parent = await browser.newPage();
  let userId = 0;
  try {
    await signIn(admin, "admin@cedar.edu.pk");
    await admin.goto(`/admin/students/${g.student_id}`);
    await expect(admin.getByTestId("student-uid")).toHaveText(/^\d{8}$/);
    const parentCard = admin.locator("div.rounded-xl", { hasText: "Parent account" }).first();
    await Promise.all([admin.waitForURL(/activation=/), parentCard.getByRole("button", { name: "Create account" }).click()]);
    const link = await admin.locator('a[href^="/activate?token="]').getAttribute("href");
    expect(link).toBeTruthy();
    [{ id: userId }] = await sql<{ id: number }[]>`select user_id as id from guardians where id = ${g.id}`;
    const [acc] = await sql<{ status: string; address: string }[]>`
      select u.status, i.value as address from users u join user_identities i on i.user_id = u.id where u.id = ${userId}`;
    expect(acc.status).toBe("invited");
    expect(acc.address).toMatch(/^parent\d{5}@parents\.cedar\.schoolpay\.pk$/);

    // Can't sign in before activation.
    await signInWith(parent, acc.address, "Whatever2026x");
    await expect(parent).toHaveURL(/error=invalid/);

    await parent.goto(link!);
    await parent.fill("#password", "FamilyPass2026");
    await parent.fill("#confirm", "FamilyPass2026");
    await Promise.all([parent.waitForURL(/activated=1/), parent.click('button:has-text("Activate account")')]);
    // The link works once.
    await parent.goto(link!);
    await expect(parent.getByText("not valid")).toBeVisible();

    await signInWith(parent, acc.address, "FamilyPass2026");
    await expect(parent).not.toHaveURL(/\/login/);
    await parent.goto("/parent");
    const names = await sql<{ full_name: string }[]>`select full_name from students where guardian_id = ${g.id} and status = 'active'`;
    for (const n of names.slice(0, 3)) await expect(parent.locator("main")).toContainText(n.full_name.split(" ")[0]);

    // Suspend: existing sessions end and sign-in is refused; reactivate restores it.
    await admin.goto(`/admin/students/${g.student_id}`);
    const card = admin.locator("div.rounded-xl", { hasText: "Parent account" }).first();
    await card.getByLabel(/Reason to suspend/).fill("Fee dispute review");
    await Promise.all([admin.waitForURL(/account=suspended/), card.getByRole("button", { name: "Suspend" }).click()]);
    await parent.goto("/parent");
    await expect(parent).toHaveURL(/login|session-expired/);
    await signInWith(parent, acc.address, "FamilyPass2026");
    await expect(parent).toHaveURL(/error=invalid/);
    await Promise.all([admin.waitForURL(/account=active/), admin.locator("div.rounded-xl", { hasText: "Parent account" }).first().getByRole("button", { name: "Reactivate" }).click()]);
    await signInWith(parent, acc.address, "FamilyPass2026");
    await expect(parent).not.toHaveURL(/\/login/);
  } finally {
    if (userId) {
      await sql`update guardians set user_id = null where user_id = ${userId}`;
      await sql`delete from users where id = ${userId}`;
    }
    await admin.close();
    await parent.close();
  }
});

test("student IDs are permanent, unique and can't be reassigned; history follows class changes", async () => {
  const [{ dupes }] = await sql<{ dupes: number }[]>`select count(*)::int as dupes from (select uid from learners group by uid having count(*) > 1) d`;
  expect(dupes).toBe(0);
  const [a, b] = await sql<{ id: number; learner_id: number; section_id: number }[]>`select id, learner_id, section_id from students where school_id = 1 and status = 'active' order by id limit 2`;
  await expect(sql`update students set learner_id = ${b.learner_id} where id = ${a.id}`).rejects.toThrow(/cannot be reassigned|duplicate/);
  // A section change is recorded without touching the ID.
  const [other] = await sql<{ id: number }[]>`select se.id from sections se join classes c on c.id = se.class_id where c.school_id = 1 and se.id <> ${a.section_id} limit 1`;
  await sql`update students set section_id = ${other.id} where id = ${a.id}`;
  await sql`update students set section_id = ${a.section_id} where id = ${a.id}`;
  const ev = await sql<{ event: string }[]>`select event from enrollment_events where student_id = ${a.id} order by id desc limit 2`;
  expect(ev.map((e) => e.event)).toEqual(["section_changed", "section_changed"]);
  const [after] = await sql<{ learner_id: number }[]>`select learner_id from students where id = ${a.id}`;
  expect(after.learner_id).toBe(a.learner_id);
  // Institutional addresses are unique, even case-insensitively.
  await expect(sql`insert into user_identities (user_id, school_id, value) select null, 1, value from user_identities limit 1`).rejects.toThrow(/duplicate/);
});

test("a transferring student keeps their SchoolPay ID at the new school (ID + date of birth required)", async ({ page }) => {
  const [s] = await sql<{ id: number; uid: string; dob: string; full_name: string }[]>`
    select s.id, l.uid, s.date_of_birth::text as dob, s.full_name from students s join learners l on l.id = s.learner_id
    where s.school_id = 1 and s.status = 'active' and s.user_id is null order by s.id desc limit 1`;
  const [cls] = await sql<{ id: number }[]>`insert into classes (school_id, name, grade_level) values (2, 'E2E Grade', 6) returning id`;
  const [sec] = await sql<{ id: number }[]>`insert into sections (class_id, name) values (${cls.id}, 'A') returning id`;
  try {
    await signIn(page, "admin@beacon.edu.pk");
    const fill = async (uid: string, dob: string) => {
      await page.goto("/admin/students/new");
      await page.fill("#full_name", s.full_name);
      await page.fill("#date_of_birth", dob);
      await page.selectOption("#section_id", String(sec.id));
      await page.fill("#guardian_name", "Transfer Guardian");
      await page.selectOption("#guardian_relationship", "Father");
      await page.fill("#guardian_phone", "+92 300 5550001");
      await page.fill("#schoolpay_id", uid);
      await page.click('button[type=submit]');
    };
    // Still enrolled at Cedar: refused.
    await fill(s.uid, s.dob);
    await expect(page.getByText("still enrolled at another school")).toBeVisible();
    await sql`update students set status = 'transferred' where id = ${s.id}`;
    // Wrong date of birth: refused with the same message as an unknown ID.
    await fill(s.uid, "2001-01-01");
    await expect(page.getByText("No student matches this SchoolPay ID and date of birth.")).toBeVisible();
    await fill(s.uid, s.dob);
    await page.waitForURL(/\/admin\/students\/\d+\?saved=1/);
    const [moved] = await sql<{ uid: string; event: string }[]>`
      select l.uid, e.event from students st join learners l on l.id = st.learner_id join enrollment_events e on e.student_id = st.id
      where st.school_id = 2 and st.learner_id = (select learner_id from students where id = ${s.id})`;
    expect(moved).toEqual({ uid: s.uid, event: "transferred_in" });
  } finally {
    await sql`delete from students where school_id = 2 and section_id = ${sec.id}`;
    await sql`delete from guardians where school_id = 2 and name = 'Transfer Guardian'`;
    await sql`delete from classes where id = ${cls.id}`;
    await sql`update students set status = 'active' where id = ${s.id}`;
  }
});

test("the database refuses cross-school links, over-payment, edited payments and log tampering", async () => {
  const [p] = await sql<{ id: number; invoice_id: number; student_id: number }[]>`select id, invoice_id, student_id from payments where school_id = 1 and invoice_id is not null and status = 'completed' limit 1`;
  // A payment row for school 2 pointing at a school-1 invoice and student.
  await expect(sql`insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method) values (2, ${p.invoice_id}, ${p.student_id}, 'X-E2E-1', 10, 'cash')`).rejects.toThrow(/foreign key/);
  await expect(sql`update payments set amount = amount + 1 where id = ${p.id}`).rejects.toThrow(/cannot be edited/);
  await expect(sql`update invoices set paid = amount - discount + fine + 100 where id = ${p.invoice_id}`).rejects.toThrow(/check constraint/);
  await expect(sql`delete from finance_events where id = (select min(id) from finance_events)`).rejects.toThrow(/append-only/);
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from finance_events where entity = 'payment' and entity_id = ${p.id}`;
  expect(n).toBeGreaterThan(0);
});

test("a double-submitted counter payment is recorded once", async ({ page }) => {
  const [s] = await sql<{ id: number; guardian_id: number }[]>`
    select s.id, s.guardian_id from students s where s.school_id = 1 and s.status = 'active' and s.guardian_id is not null
      and not exists (select 1 from invoices i where i.student_id = s.id and i.status in ('unpaid','partial','overdue')) order by s.id desc limit 1`;
  const [inv] = await sql<{ id: number }[]>`insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount, status)
    values (1, ${s.id}, ${`E2E-IDEM-${Date.now()}`}, 'E2E idempotency', '2026-01-01', '2026-12-31', 3000, 'unpaid') returning id`;
  try {
    await signIn(page, "accounts@cedar.edu.pk");
    await page.goto(`/accountant/collect?family=${s.guardian_id}&student=${s.id}`);
    await page.selectOption("#student_id", String(s.id));
    await page.fill("#amount", "1000");
    // Submit the same form three times before the first response arrives.
    await page.evaluate(() => {
      const f = document.querySelector<HTMLFormElement>('input[name="idempotency_key"]')!.form!;
      f.requestSubmit(); f.requestSubmit(); f.requestSubmit();
    });
    await page.waitForURL(/\/receipts\/RCPT-\d+/);
    await page.waitForTimeout(1500);
    const pays = await sql`select id from payments where invoice_id = ${inv.id}`;
    expect(pays.length).toBe(1);
    const [i] = await sql<{ paid: number }[]>`select paid::float from invoices where id = ${inv.id}`;
    expect(i.paid).toBe(1000);
  } finally {
    await sql`delete from cash_book where ref_type = 'payment' and ref_id in (select id from payments where invoice_id = ${inv.id})`;
    await sql`delete from payments where invoice_id = ${inv.id}`;
    await sql`delete from invoices where id = ${inv.id}`;
  }
});

test("only a correctly signed gateway webhook settles an online payment, exactly once", async ({ request }) => {
  const [inv] = await sql<{ id: number; student_id: number }[]>`
    select i.id, i.student_id from invoices i where i.school_id = 1 and i.status in ('unpaid','overdue','partial') and i.amount - i.discount + i.fine - i.paid >= 2000 order by i.id limit 1`;
  const intent = `pi_${Date.now().toString(16).padStart(24, "0").slice(-24)}`;
  await sql`insert into payment_intents (id, school_id, invoice_id, amount, gateway, status) values (${intent}, 1, ${inv.id}, 2000, 'JazzCash', 'processing')`;
  const [before] = await sql<{ paid: number }[]>`select paid::float from invoices where id = ${inv.id}`;
  const event = (amount: number, id: string) => JSON.stringify({ event_id: id, intent_id: intent, status: "succeeded", amount, provider_ref: `JC-${id}` });
  const post = (body: string, sig: string) => request.post("/api/payments/webhook/jazzcash", { data: body, headers: { "content-type": "application/json", "x-schoolpay-signature": sig } });
  try {
    // Unsigned, wrongly signed and stale calls are rejected.
    expect((await post(event(2000, "evt-a"), "t=1,v1=" + "0".repeat(64))).status()).toBe(401);
    expect((await post(event(2000, "evt-a"), sign(event(2000, "evt-a"), Math.floor(Date.now() / 1000) - 900))).status()).toBe(401);
    // Signed but the amount doesn't match the intent: recorded, not paid.
    const mism = await post(event(9999, "evt-b"), sign(event(9999, "evt-b")));
    expect(await mism.json()).toMatchObject({ outcome: "amount_mismatch" });
    await sql`update payment_intents set status = 'processing' where id = ${intent}`;
    // Correct event settles once; the provider's retry is acknowledged without a second payment.
    const ok = await post(event(2000, "evt-c"), sign(event(2000, "evt-c")));
    expect((await ok.json()).outcome).toMatch(/^settled:RCPT-/);
    const retry = await post(event(2000, "evt-c"), sign(event(2000, "evt-c")));
    expect(await retry.json()).toMatchObject({ duplicate: true });
    const again = await post(event(2000, "evt-d"), sign(event(2000, "evt-d")));
    expect(await again.json()).toMatchObject({ outcome: "already_settled" });
    const pays = await sql`select id from payments where id = (select payment_id from payment_intents where id = ${intent})`;
    expect(pays.length).toBe(1);
    const [after] = await sql<{ paid: number }[]>`select paid::float from invoices where id = ${inv.id}`;
    expect(after.paid - before.paid).toBe(2000);
    // Unknown providers are not accepted.
    expect((await request.post("/api/payments/webhook/unknown", { data: "{}" })).status()).toBe(404);
  } finally {
    const [pi] = await sql<{ payment_id: number | null }[]>`select payment_id from payment_intents where id = ${intent}`;
    await sql`delete from payment_intents where id = ${intent}`;
    if (pi?.payment_id) {
      const [p] = await sql<{ amount: number }[]>`select amount::float from payments where id = ${pi.payment_id}`;
      await sql`delete from cash_book where ref_type = 'payment' and ref_id = ${pi.payment_id}`;
      await sql`delete from payments where id = ${pi.payment_id}`;
      await sql`update invoices set paid = paid - ${p.amount}, status = case when paid - ${p.amount} <= 0 then 'unpaid' else 'partial' end where id = ${inv.id}`;
    }
    await sql`delete from payment_webhook_events where intent_id = ${intent}`.catch(() => {});
  }
});

test("an expired subscription makes the school read-only (after grace), never deletes data, and renewal restores it", async ({ page }) => {
  const [sub] = await sql<{ renews_on: string; status: string }[]>`select renews_on::text, status from subscriptions where school_id = 2`;
  try {
    await sql`update subscriptions set renews_on = current_date - 3, status = 'active' where school_id = 2`;
    await signIn(page, "admin@beacon.edu.pk");
    await page.goto("/admin/billing");
    await expect(page.getByText("Grace period").first()).toBeVisible();

    await sql`update subscriptions set renews_on = current_date - 30, status = 'active' where school_id = 2`;
    await page.goto("/admin/settings/identity");
    await expect(page.getByText("read-only").first()).toBeVisible();
    await page.fill("#admission_format", "BGS-{SEQ}");
    await Promise.all([page.waitForURL(/subscription-lapsed/), page.click('button:has-text("Save identity settings")')]);
    const [s] = await sql<{ value: unknown }[]>`select value from school_settings where school_id = 2 and key = 'identity'`;
    expect(JSON.stringify(s?.value ?? {})).not.toContain("BGS-");
    // The same form sent by the browser itself, before the page's JavaScript has loaded, is refused too.
    const html = await (await page.request.get("/admin/settings/identity")).text(), unquote = (v = "") => v.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    const form = html.match(/<form[^>]*>(?:(?!<\/form>)[\s\S])*name="admission_format"[\s\S]*?<\/form>/)![0];
    const hidden = Object.fromEntries([...form.matchAll(/<input[^>]*type="hidden"[^>]*>/g)].map(([t]) => [unquote(t.match(/ name="([^"]*)"/)![1]), unquote(t.match(/ value="([^"]*)"/)?.[1])]));
    expect(Object.keys(hidden).some((k) => k.startsWith("$ACTION"))).toBe(true);
    const plain = await page.request.post("/admin/settings/identity", { multipart: { ...hidden, admission_format: "BGS-{SEQ}" }, maxRedirects: 0 });
    expect([plain.status(), plain.headers().location]).toEqual([303, expect.stringContaining("/subscription-lapsed")]);
    const [again] = await sql<{ value: unknown }[]>`select value from school_settings where school_id = 2 and key = 'identity'`;
    expect(JSON.stringify(again?.value ?? {})).not.toContain("BGS-");
    // Reading still works.
    await page.goto("/admin/billing");
    await expect(page.getByText("Expired (read-only)")).toBeVisible();

    // The daily job marks it expired; paying the renewal invoice brings it back.
    const cron = await page.request.get("/api/cron/subscriptions", { headers: { authorization: "Bearer e2e-cron-secret" } });
    expect(cron.status()).toBe(200);
    const [{ status }] = await sql<{ status: string }[]>`select status from subscriptions where school_id = 2`;
    expect(status).toBe("expired");
    await sql`insert into platform_invoices (school_id, invoice_no, period, amount, status, due_on, months, billing_cycle, kind)
      values (2, ${`SP-E2E-${Date.now()}`}, 'E2E renewal', 15000, 'open', current_date, 1, 'monthly', 'renewal') returning id`;
    // The platform owner records the payment; that is what renews the subscription.
    const owner = await page.context().browser()!.newPage();
    await signIn(owner, "super@schoolpay.pk");
    await owner.goto("/platform/billing?school=2");
    const row = owner.locator("tr", { hasText: "E2E renewal" });
    await row.getByRole("textbox", { name: /Settlement reference/ }).fill("E2E-VERIFIED-RENEWAL");
    await Promise.all([owner.waitForURL(/invoice=paid/), row.getByRole("button", { name: "Record settlement" }).click()]);
    await owner.close();
    const [renewed] = await sql<{ status: string; ok: boolean }[]>`select status, renews_on >= current_date + 27 as ok from subscriptions where school_id = 2`;
    const [{ overdue }] = await sql<{ overdue: boolean }[]>`
      select exists(select 1 from platform_invoices where school_id = 2 and status = 'overdue') as overdue`;
    expect(renewed).toEqual({ status: overdue ? "past_due" : "active", ok: true });
    await page.goto("/admin/settings/identity");
    await page.fill("#admission_format", "BGS-{SEQ}");
    await Promise.all([page.waitForURL(/saved=1/), page.click('button:has-text("Save identity settings")')]);
    // Unauthenticated cron calls are refused.
    expect((await page.request.get("/api/cron/subscriptions")).status()).toBe(401);
  } finally {
    await sql`update subscriptions set renews_on = ${sub.renews_on}, status = ${sub.status} where school_id = 2`;
    await sql`delete from school_settings where school_id = 2 and key = 'identity'`;
    await sql`delete from platform_invoices where school_id = 2 and invoice_no like 'SP-E2E-%'`;
  }
});

test("plan limits are enforced on the server when adding students", async ({ page }) => {
  const [plan] = await sql<{ id: number; max_students: number }[]>`select p.id, p.max_students from subscriptions s join subscription_plans p on p.id = s.plan_id where s.school_id = 2`;
  const [cls] = await sql<{ id: number }[]>`insert into classes (school_id, name, grade_level) values (2, 'E2E Limit', 7) returning id`;
  const [sec] = await sql<{ id: number }[]>`insert into sections (class_id, name) values (${cls.id}, 'A') returning id`;
  try {
    await sql`update subscription_plans set max_students = 10 where id = ${plan.id}`;
    // Fill the plan to its limit.
    const [g] = await sql<{ id: number }[]>`insert into guardians (school_id, name, phone) values (2, 'Limit Guardian', '+92 300 5550002') returning id`;
    await sql`insert into students (school_id, admission_no, full_name, section_id, guardian_id) select 2, '', 'Limit Student ' || n, ${sec.id}, ${g.id} from generate_series(1, 10) n`;
    await signIn(page, "admin@beacon.edu.pk");
    await page.goto("/admin/students/new");
    await page.fill("#full_name", "One Too Many");
    await page.fill("#date_of_birth", "2014-03-01");
    await page.selectOption("#section_id", String(sec.id));
    await page.fill("#guardian_name", "Limit Guardian");
    await page.selectOption("#guardian_relationship", "Father");
    await page.fill("#guardian_phone", "+92 300 5550002");
    await page.click("button[type=submit]");
    await expect(page.getByText(/plan allows 10 active students/)).toBeVisible();
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from students where school_id = 2 and full_name = 'One Too Many'`;
    expect(n).toBe(0);
    // Admission numbers came from the school's counter, without collisions.
    const [{ distinct }] = await sql<{ distinct: number }[]>`select count(distinct admission_no)::int as distinct from students where school_id = 2`;
    expect(distinct).toBe(10);
  } finally {
    await sql`update subscription_plans set max_students = ${plan.max_students} where id = ${plan.id}`;
    await sql`delete from students where school_id = 2 and section_id = ${sec.id}`;
    await sql`delete from guardians where school_id = 2 and name = 'Limit Guardian'`;
    await sql`delete from classes where id = ${cls.id}`;
  }
});
