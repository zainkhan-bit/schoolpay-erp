/** Security checks: data separation between schools, families and roles; lockouts; rate limits; headers. */
import { expect, test, type APIRequestContext } from "@playwright/test";
import postgres from "postgres";
import { signIn } from "./helpers";
import { createHash, randomBytes } from "node:crypto";

const sql = postgres(process.env.DATABASE_URL ?? "postgres://schoolpay:schoolpay@localhost/schoolpay", { onnotice: () => {}, max: 2 });
const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const tokens: Record<string, string> = {};
async function cookieFor(email: string) {
  if (!tokens[email]) {
    const [u] = await sql<{ id: number }[]>`select id from users where email = ${email}`;
    const t = randomBytes(32).toString("hex");
    await sql`insert into sessions (id, user_id, expires_at) values (${hash(t)}, ${u.id}, now() + interval '1 hour')`;
    tokens[email] = t;
  }
  return `sp_session=${tokens[email]}`;
}
test.afterAll(async () => {
  for (const t of Object.values(tokens)) await sql`delete from sessions where id = ${hash(t)}`;
  await sql.end();
});

async function body(request: APIRequestContext, as: string | null, url: string) {
  const r = await request.get(url, { headers: as ? { cookie: await cookieFor(as) } : {}, maxRedirects: 0 });
  return { status: r.status(), text: r.status() < 300 ? await r.text() : "" };
}

// Records from Cedar School, and text that would only appear if they leaked.
async function samples() {
  const other = sql<{ receipt_no: string; invoice_no: string; name: string; student_id: number }[]>`
    select p.receipt_no, i.invoice_no, s.full_name as name, s.id as student_id from payments p join students s on s.id = p.student_id
    join invoices i on i.student_id = s.id left join guardians g on g.id = s.guardian_id
    where s.school_id = 1 and g.user_id is distinct from (select id from users where email = 'parent@cedar.edu.pk') limit 1`;
  const slip = sql<{ id: number; name: string }[]>`select p.id, e.name from payslips p join employees e on e.id = p.employee_id
    where e.user_id is distinct from (select id from users where email = 'teacher@cedar.edu.pk') limit 1`;
  const [[o], [s], [exam]] = await Promise.all([other, slip, sql<{ id: number }[]>`select exam_id as id from exam_marks where student_id = 1 limit 1`]);
  return { o, s, exam: exam.id };
}

test("another school's admin sees none of Cedar's records", async ({ request }) => {
  const { o, s, exam } = await samples();
  const as = "admin@beacon.edu.pk";
  for (const [url, secret] of [
    [`/admin/students/${o.student_id}`, o.name], [`/admin/students/${o.student_id}/edit`, o.name], [`/receipts/${o.receipt_no}`, o.name],
    [`/invoices/${o.invoice_no}`, o.name], [`/payslips/${s.id}`, s.name], [`/hr/employees/1`, "Farah Javed"], [`/report-cards/${exam}/${o.student_id}`, o.name],
    ["/admin/settings/export", o.name], ["/hr/employees/export", s.name], ["/reports/fees/export", o.receipt_no], [`/search?q=${o.receipt_no}`, o.name],
  ] as const) {
    const r = await body(request, as, url);
    expect(r.text.includes(secret), `${url} leaked "${secret}"`).toBe(false);
  }
});

test("families, students and staff only see what their role allows", async ({ request }) => {
  const { o, s, exam } = await samples();
  const checks: [string, string, string][] = [
    ["parent@cedar.edu.pk", `/receipts/${o.receipt_no}`, o.name],
    ["parent@cedar.edu.pk", `/invoices/${o.invoice_no}`, o.name],
    ["parent@cedar.edu.pk", `/report-cards/${exam}/${o.student_id}`, o.name],
    ["parent@cedar.edu.pk", `/parent/child?student=${o.student_id}`, o.name],
    ["parent@cedar.edu.pk", `/parent/fees/pay/${o.invoice_no}`, o.name],
    ["parent@cedar.edu.pk", `/payslips/${s.id}`, s.name],
    ["student@cedar.edu.pk", `/receipts/${o.receipt_no}`, o.name],
    ["student@cedar.edu.pk", `/report-cards/${exam}/${o.student_id}`, o.name],
    ["teacher@cedar.edu.pk", `/receipts/${o.receipt_no}`, o.name],
    ["teacher@cedar.edu.pk", `/invoices/${o.invoice_no}`, o.name],
    ["teacher@cedar.edu.pk", `/payslips/${s.id}`, s.name],
    ["teacher@cedar.edu.pk", "/hr/employees/export", s.name],
    ["library@cedar.edu.pk", `/receipts/${o.receipt_no}`, o.name],
    ["transport@cedar.edu.pk", `/invoices/${o.invoice_no}`, o.name],
    ["coordinator@cedar.edu.pk", "/admin/settings/export", o.name],
    ["admin@cedar.edu.pk", "/platform/audit/export", "super@schoolpay.pk"],
  ];
  for (const [as, url, secret] of checks) {
    const r = await body(request, as, url);
    expect(r.text.includes(secret), `${as} ${url} leaked "${secret}"`).toBe(false);
  }
  // The rightful owners still see their records.
  expect((await body(request, "admin@cedar.edu.pk", `/receipts/${o.receipt_no}`)).text).toContain(o.name);
  expect((await body(request, "accounts@cedar.edu.pk", `/invoices/${o.invoice_no}`)).text).toContain(o.name);
});

test("signed-out visitors are sent to sign in", async ({ request }) => {
  const { o } = await samples();
  for (const url of [`/receipts/${o.receipt_no}`, "/admin", "/admin/settings/export", "/parent", "/hr/employees/export"]) {
    const r = await request.get(url, { maxRedirects: 0 });
    expect([302, 303, 307, 403], url).toContain(r.status());
  }
});

test("every response carries the browser security headers", async ({ request }) => {
  const r = await request.get("/login");
  const h = r.headers();
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(h["x-powered-by"]).toBeUndefined();
});

test("five wrong passwords lock out the network they come from, not the owner, and a reset unlocks it", async ({ page, browser }) => {
  await page.setExtraHTTPHeaders({ "x-real-ip": `203.0.113.${Math.floor(Math.random() * 200) + 1}` });
  const email = `lock${Date.now()}@cedar.edu.pk`;
  const [{ id }] = await sql<{ id: number }[]>`insert into users (school_id, name, email, role, password_hash, status, onboarded_at)
    select 1, 'Lock Test', ${email}, 'teacher', password_hash, 'active', now() from users where email = 'teacher@cedar.edu.pk' returning id`;
  await sql`insert into user_emails (user_id, kind, address, verified_at) values (${id}, 'personal', ${email}, now())`;
  try {
    for (let i = 0; i < 5; i++) {
      await page.goto("/login");
      await page.fill("#email", email);
      await page.fill("#password", "wrong-password-1");
      await Promise.all([page.waitForURL(/error=invalid|account-locked/), page.click("button[type=submit]")]);
    }
    await expect(page).toHaveURL(/account-locked/);
    // Even the right password is refused while locked.
    await page.goto("/login");
    await page.fill("#email", email);
    await page.fill("#password", "SchoolPay#2026");
    await Promise.all([page.waitForURL(/account-locked/), page.click("button[type=submit]")]);
    const [u] = await sql<{ locked_until: Date | null; status: string }[]>`select locked_until, status from users where id = ${id}`;
    expect(u).toEqual({ locked_until: null, status: "active" });
    // The owner, on another network, still gets in.
    const owner = await browser.newPage();
    await owner.goto("/login");
    await owner.fill("#email", email);
    await owner.fill("#password", "SchoolPay#2026");
    await Promise.all([owner.waitForURL((url) => url.pathname.startsWith("/teacher")), owner.click("button[type=submit]")]);
    await owner.close();
    // Guessing from many networks does lock the account itself.
    await sql`update users set failed_logins = 29 where id = ${id}`;
    const far = await browser.newPage({ extraHTTPHeaders: { "x-real-ip": "198.51.100.7" } });
    await far.goto("/login");
    await far.fill("#email", email);
    await far.fill("#password", "wrong-password-1");
    await Promise.all([far.waitForURL(/account-locked/), far.click("button[type=submit]")]);
    await far.close();
    const [everywhere] = await sql<{ locked: boolean }[]>`select locked_until > now() + interval '14 minutes' as locked from users where id = ${id}`;
    expect(everywhere.locked).toBe(true);
    await page.goto("/forgot-password");
    await page.fill("#email", email);
    await page.click("button[type=submit]");
    await page.locator('a[href^="/reset-password?token="]').click();
    await page.fill("#password", "NewPassword2026");
    await page.fill("#confirm", "NewPassword2026");
    await Promise.all([page.waitForURL(/reset=1/), page.click("button[type=submit]")]);
    const [after] = await sql<{ locked_until: Date | null }[]>`select locked_until from users where id = ${id}`;
    expect(after.locked_until).toBeNull();
  } finally {
    await sql`delete from users where id = ${id}`;
  }
});

test("reset links are never shown on screen for real (non-demo) accounts", async ({ page }) => {
  const email = `real${Date.now()}@example.org`;
  const [{ id }] = await sql<{ id: number }[]>`insert into users (school_id, name, email, role, password_hash, status)
    select 1, 'Real Person', ${email}, 'teacher', password_hash, 'active' from users where email = 'teacher@cedar.edu.pk' returning id`;
  await sql`insert into user_emails (user_id, kind, address, verified_at) values (${id}, 'personal', ${email}, now())`;
  try {
    await page.goto("/forgot-password");
    await page.fill("#email", email);
    await page.click("button[type=submit]");
    await expect(page.getByText("reset link is on its way")).toBeVisible();
    await expect(page.locator('a[href^="/reset-password?token="]')).toHaveCount(0);
  } finally {
    await sql`delete from users where id = ${id}`;
  }
});

test("document checks are rate limited per network", async ({ request }) => {
  const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
  await sql`delete from rate_limits where key like ${`%${ip}`}`;
  let last = "";
  for (let i = 0; i < 31; i++) last = await (await request.get(`/check/NOPE${i}`, { headers: { "x-forwarded-for": ip } })).text();
  expect(last).toContain("Too many checks");
  await sql`delete from rate_limits where key like ${`%${ip}`}`;
});

test("only the page's own scripts run", async ({ page }) => {
  const refused: string[] = [], nonces = new Set<string>();
  page.on("console", (m) => { if (/content security policy/i.test(m.text())) refused.push(m.text()); });
  page.on("pageerror", (e) => refused.push(String(e)));
  await signIn(page, "admin@cedar.edu.pk");
  for (const path of ["/admin", "/admin/finance", "/admin/students", "/admin/attendance", "/print", "/account", "/pricing", "/offline", "/check", "/no-such-page"]) {
    const res = await page.goto(path), policy = res!.headers()["content-security-policy"];
    const nonce = policy.match(/'nonce-([0-9a-f]{32})'/)?.[1];
    expect(policy.match(/script-src[^;]*/)![0], path).not.toContain("unsafe-inline");
    expect(nonce, path).toBeTruthy();
    nonces.add(nonce!);
    // every script in the page as it was sent carries this answer's nonce
    const scripts = (await res!.text()).match(/<script\b[^>]*>/g) ?? [];
    expect(scripts.filter((s) => !s.includes(`nonce="${nonce}"`)), path).toEqual([]);
  }
  expect(nonces.size).toBe(10);
  expect(refused).toEqual([]);
  // Markup that slips into a page stays without effect.
  await page.goto("/admin");
  await page.evaluate(() => {
    const box = document.createElement("div");
    box.innerHTML = `<img src="/none.png" onerror="window.hit = 'handler'">`;
    document.body.append(box);
    const inline = document.createRange().createContextualFragment("<script>window.hit = 'inline'</" + "script>");
    document.body.append(inline);
  });
  await expect.poll(() => refused.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as unknown as { hit?: string }).hit)).toBeUndefined();
});
