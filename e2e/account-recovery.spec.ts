/** Back into an account with a forgotten password: by the person's own proved email, with a guardian's help, or through the school office. */
import { createHash } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { totpCode } from "../src/lib/totp";
import { PASSWORD, trackErrors } from "./helpers";
import { linkIn, mailSite, proveEmail, signInAt, type MailSite } from "./mail-server";
import { db, testSchool, type TestSchool } from "./test-school";

test.describe.configure({ mode: "serial" });
let site: MailSite, s: TestSchool, other: TestSchool, page: Page, errors: string[];
type Person = { id: number; email: string; name: string };
type Child = Person & { studentId: number; uid: string; address: string };
let guardian: Person, guardianId: number, zoya: Child, omar: Child, cousin: Child, foreign: Child;
const own = (n: string) => `${s.run}-${n}@home.test`, NEW = "Fresh-Start-2027";
const SAME = "If this account exists and has a verified personal email";

async function child(school: TestSchool, name: string, roll: number, guardian: number | null): Promise<Child> {
  const studentId = await school.addStudent(name, "4A", roll), u = await school.user(`${name} Tester`, "student");
  await db`update students set user_id = ${u.id}, guardian_id = ${guardian} where id = ${studentId}`;
  const [{ address }] = await db<{ address: string }[]>`select assign_institutional_email(${u.id}) as address`;
  await db`update users set email = ${address} where id = ${u.id}`;
  const [{ uid }] = await db<{ uid: string }[]>`select l.uid from students st join learners l on l.id = st.learner_id where st.id = ${studentId}`;
  return { ...u, studentId, uid, address };
}
const guardianOf = async (school: TestSchool, user: Person) =>
  (await db<{ id: number }[]>`insert into guardians (school_id, name, relationship, phone, user_id) values (${school.id}, ${user.name}, 'Mother', '+92 300 5550021', ${user.id}) returning id`)[0].id;
const forgotten = async (identifier: string) => {
  await page.goto(`${site.base}/forgot-password`);
  await page.fill("#email", identifier);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(SAME)).toBeVisible();
  return page.locator("form").innerText();
};
const choose = async (p: Page, password: string) => {
  await p.fill("#password", password);
  await p.fill("#confirm", password);
  await p.getByRole("button", { name: "Update password" }).click();
};
const works = async (identifier: string, password: string) => { await signInAt(page, site.base, identifier, password); return !page.url().includes("error="); };
/** The limits count links in the database: age them. */
const later = (id: number) => db`update auth_tokens set created_at = created_at - interval '2 hours' where user_id = ${id}`;
/** The guardian's page for one child, up to the link. */
async function help(c: Child) {
  await signInAt(page, site.base, guardian.email, PASSWORD);
  await page.goto(`${site.base}/parent/child?child=${c.studentId}`);
  await page.getByRole("link", { name: "Help reset password" }).click();
  await expect(page.locator("main h1")).toHaveText("Help reset password");
  await page.fill("#password", PASSWORD);
  await page.getByRole("button", { name: "Make a password link" }).click();
  return (await page.getByTestId("recovery").getByRole("link").getAttribute("href"))!;
}
async function asChild(browser: Browser, link: string, act: (p: Page) => Promise<void>) {
  const context = await browser.newContext(), p = await context.newPage();
  await p.goto(link);
  await act(p);
  const cookies = await context.cookies();
  await context.close();
  return cookies.map((c) => c.name);
}

test.beforeAll(async ({ browser }) => {
  [s, other, site] = await Promise.all([testSchool("back", [[4, ["A"], 30]]), testSchool("backb", [[4, ["A"], 30]]), mailSite()]);
  guardian = await s.user("Amna Guardian", "parent");
  guardianId = await guardianOf(s, guardian);
  zoya = await child(s, "Zoya", 1, guardianId);
  omar = await child(s, "Omar", 2, guardianId);
  cousin = await child(s, "Cousin", 3, await guardianOf(s, await s.user("Other Parent", "parent")));
  foreign = await child(other, "Foreign", 1, await guardianOf(other, await other.user("Far Parent", "parent")));
  await proveEmail(zoya.id, own("zoya"));
  page = await (await browser.newContext()).newPage();
  errors = trackErrors(page);
});
test.afterAll(() => { site?.stop(); expect(errors).toEqual([]); });

test("every sign-in name reaches the one verified address", async () => {
  for (const id of [zoya.uid, zoya.address, own("zoya")]) {
    await later(zoya.id);
    const n = site.mailsTo(own("zoya")).length;
    await forgotten(id);
    await expect.poll(() => site.mailsTo(own("zoya")).length, { message: id }).toBe(n + 1);
  }
  expect(site.mailsTo(zoya.address)).toEqual([]);
  // Only the newest link works, and asking again within a minute sends nothing.
  const links = site.mailsTo(own("zoya")).map(linkIn);
  await page.goto(links[0]);
  expect(page.url()).toContain("/reset-password/expired");
  await forgotten(zoya.uid);
  await site.settle();
  expect(site.mailsTo(own("zoya"))).toHaveLength(3);
});

test("the page answers the same for nobody, no verified address, a closed account and a broken mail server", async () => {
  await later(zoya.id);
  const text = await forgotten(own("nobody"));
  const sent = site.inbox.length;
  expect(await forgotten(omar.uid)).toBe(text);
  expect(await forgotten(s.admin.email)).toBe(text); // a sign-in email that was never proved
  const closed = await s.user("Closed Person", "teacher");
  await proveEmail(closed.id, own("closed"));
  await db`update users set status = 'disabled' where id = ${closed.id}`;
  expect(await forgotten(closed.email)).toBe(text);
  await site.settle();
  expect(site.inbox).toHaveLength(sent);
  site.refuse.add(own("zoya"));
  expect(await forgotten(zoya.uid)).toBe(text);
  await expect.poll(async () => (await db<{ d: string }[]>`select details->>'delivery' as d from audit_log where user_id = ${zoya.id} and action = 'auth.reset_requested' order by id desc limit 1`)[0]?.d).toBe("failed");
  site.refuse.clear();
  // Guidance for people without an address is there for everyone.
  await expect(page.getByText("choose “Help reset password”")).toBeVisible();
});

test("a reset works once, ends every session, and leaves two-step verification on", async ({ browser }) => {
  const staff = await s.user("Sana Staff", "librarian"), secret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
  await proveEmail(staff.id, own("sana"));
  // Alerts by email are off. Recovery has nothing to do with them.
  await db`insert into notification_settings (user_id, email) values (${staff.id}, false)`;
  await db`update users set mfa_enabled = true, totp_secret = ${secret}, totp_enabled_at = now() where id = ${staff.id}`;
  await db`insert into sessions (id, user_id, expires_at) values (${`${s.run}-old`}, ${staff.id}, now() + interval '1 day')`;
  const challenge = createHash("sha256").update(`${s.run}-mfa`).digest("hex");
  await db`insert into auth_tokens (user_id, kind, token, expires_at) values (${staff.id}, 'mfa', ${challenge}, now() + interval '10 minutes')`;
  await page.context().clearCookies();
  await forgotten(staff.email);
  const link = linkIn(await site.mail(own("sana"), /Reset your password/));
  const second = await (await browser.newContext()).newPage();
  await Promise.all([page.goto(link), second.goto(link)]);
  // Two tabs with the same link: one of them changes the password.
  await Promise.all([choose(page, NEW), choose(second, `${NEW}b`)]);
  await Promise.all([page, second].map((p) => p.waitForURL(/\/login\?reset=1|\/expired/)));
  expect([page.url(), second.url()].filter((u) => u.includes("reset=1"))).toHaveLength(1);
  const password = page.url().includes("reset=1") ? NEW : `${NEW}b`;
  await second.context().close();
  expect(await db`select 1 from sessions where user_id = ${staff.id}`).toHaveLength(0);
  expect(await db`select 1 from auth_tokens where token = ${challenge} and used_at is null`).toHaveLength(0);
  await site.mail(own("sana"), /Your password was changed/);
  await page.goto(link);
  expect(page.url()).toContain("/reset-password/expired");
  // The authenticator is still asked for.
  await signInAt(page, site.base, staff.email, password);
  expect(page.url()).toContain("/verify");
  await page.fill("#code", totpCode(secret));
  await page.getByRole("button", { name: "Verify identity" }).click();
  await page.waitForURL(/\/library/);
});

test("an expired reset link changes nothing", async () => {
  await later(zoya.id);
  await page.context().clearCookies();
  await forgotten(zoya.uid);
  await expect.poll(() => db`select 1 from auth_tokens where user_id = ${zoya.id} and kind = 'reset' and used_at is null`.then((r) => r.length)).toBe(1);
  await site.settle();
  await page.goto(linkIn(site.mailsTo(own("zoya")).at(-1)!));
  await db`update auth_tokens set expires_at = now() where user_id = ${zoya.id} and kind = 'reset'`;
  await choose(page, NEW);
  await page.waitForURL(/\/expired/);
  expect(await works(zoya.uid, PASSWORD)).toBe(true);
});

test("a guardian first proves their own email", async () => {
  await signInAt(page, site.base, guardian.email, PASSWORD);
  await page.goto(`${site.base}/parent/child/password?child=${zoya.studentId}`);
  await expect(page.getByText("First verify your own personal email.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Make a password link" })).toHaveCount(0);
  await proveEmail(guardian.id, own("amna"));
});

test("a guardian helps one child, who chooses the password without anyone being signed in", async ({ browser }) => {
  await signInAt(page, site.base, guardian.email, PASSWORD);
  await page.goto(`${site.base}/parent/child/password?child=${zoya.studentId}`);
  await page.fill("#password", "not-my-password-1");
  await page.getByRole("button", { name: "Make a password link" }).click();
  await expect(page.getByText("Your password is incorrect.")).toBeVisible();
  const link = await help(zoya);
  const cookies = await asChild(browser, link, async (p) => {
    await expect(p.getByText("Only Zoya Tester should fill this in.")).toBeVisible();
    await choose(p, NEW);
    await expect(p.getByText("The new password is saved.")).toBeVisible();
  });
  expect(cookies).not.toContain("sp_session");
  // The guardian is still themselves, and the link is used up.
  await page.goto(`${site.base}/parent`);
  await expect(page.locator("main h1")).toHaveText("My children");
  await page.goto(link);
  await expect(page.getByText("already used")).toBeVisible();
  expect(await works(zoya.uid, NEW)).toBe(true);
  expect(await works(zoya.uid, PASSWORD)).toBe(false);
  expect(await works(omar.uid, PASSWORD)).toBe(true);
  expect((await site.mail(own("zoya"), /Your password was changed/)).text).toContain("Amna Guardian");
  const told = await db<{ user_id: number }[]>`select user_id from notifications where user_id in (${zoya.id}, ${guardian.id}) and title in ('Your password was changed', 'Password changed')`;
  expect(told.map((n) => n.user_id).sort()).toEqual([zoya.id, guardian.id].sort());
});

test("a guardian can't help another family's child, a child of another school, or one the office keeps to itself", async () => {
  await signInAt(page, site.base, guardian.email, PASSWORD);
  // The page never swaps in another child: it goes back to the family's own overview.
  for (const c of [cousin, foreign]) {
    await page.goto(`${site.base}/parent/child/password?child=${c.studentId}`);
    await page.waitForURL(`${site.base}/parent/child`);
    await expect(page.locator("main")).not.toContainText(c.name);
  }
  // Nor when the form is sent with another child's number, or straight in the database.
  for (const c of [cousin, foreign]) {
    const [{ ok }] = await db<{ ok: boolean }[]>`select recovery_allowed('guardian', ${guardian.id}, ${c.id}) as ok`;
    expect(ok).toBe(false);
  }
  await db`update students set guardian_id = null where id = ${omar.studentId}`;
  await page.goto(`${site.base}/parent/child/password?child=${zoya.studentId}`);
  await db`update students set guardian_id = ${guardianId} where id = ${omar.studentId}`;
  await db`update students set guardian_id = null where id = ${zoya.studentId}`; // unlinked while the form is open
  await page.fill("#password", PASSWORD);
  await page.getByRole("button", { name: "Make a password link" }).click();
  await expect(page.getByText("You can’t reset this password.")).toBeVisible();
  await db`update students set guardian_id = ${guardianId} where id = ${zoya.studentId}`;

  // The office stops it for Omar only, his sister is not affected.
  await signInAt(page, site.base, s.admin.email, PASSWORD);
  await page.goto(`${site.base}/admin/students/${omar.studentId}`);
  await page.getByRole("button", { name: "Stop this" }).click();
  await expect(page.getByText("Only the school office can help")).toBeVisible();
  await signInAt(page, site.base, guardian.email, PASSWORD);
  await page.goto(`${site.base}/parent/child/password?child=${omar.studentId}`);
  await expect(page.getByText("The school office handles password help for this child.")).toBeVisible();
  await page.goto(`${site.base}/parent/child/password?child=${zoya.studentId}`);
  await expect(page.getByRole("button", { name: "Make a password link" })).toBeVisible();
});

test("a link that was made stops when the relationship or the child's place ends", async ({ browser }) => {
  const stops: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
    ["guardian changed", () => db`update students set guardian_id = null where id = ${zoya.studentId}`, () => db`update students set guardian_id = ${guardianId} where id = ${zoya.studentId}`],
    ["guardian's account closed", () => db`update users set status = 'suspended' where id = ${guardian.id}`, () => db`update users set status = 'active' where id = ${guardian.id}`],
    ["permission stopped", () => db`update students set guardian_recovery = false where id = ${zoya.studentId}`, () => db`update students set guardian_recovery = true where id = ${zoya.studentId}`],
    ["child left the school", () => db`update students set status = 'transferred' where id = ${zoya.studentId}`, () => db`update students set status = 'active' where id = ${zoya.studentId}`],
    ["expired", () => db`update auth_tokens set expires_at = now() where user_id = ${zoya.id} and kind = 'recover'`, async () => {}],
  ];
  for (const [why, end, undo] of stops) {
    await later(zoya.id);
    const link = await help(zoya);
    await asChild(browser, link, async (p) => {
      await expect(p.getByRole("button", { name: "Update password" }), why).toBeVisible();
      await end(); // after the page was opened, before the password is sent
      await choose(p, "Should-Not-Work-1");
      await expect(p.getByText("no longer applies"), why).toBeVisible();
    });
    await undo();
    expect(await works(zoya.uid, NEW), why).toBe(true);
  }
});

test("the school office helps with a reason, and never sees or sets a password", async ({ browser }) => {
  await signInAt(page, site.base, s.admin.email, PASSWORD);
  await page.goto(`${site.base}/admin/students/${omar.studentId}`);
  const panel = page.locator("#accounts");
  await expect(panel).toContainText("Needs help: no verified email");
  await expect(panel).not.toContainText(own("amna")); // the guardian's proved address is theirs
  await panel.getByLabel("Reason for a new password link for student account").fill("Forgot it, came with ID card");
  await panel.getByRole("button", { name: "New password link" }).first().click();
  const link = `${site.base}${await page.getByTestId("recovery-link").getAttribute("href")}`;
  expect(page.url()).not.toContain("token");
  await asChild(browser, link, async (p) => { await choose(p, NEW); await expect(p.getByText("The new password is saved.")).toBeVisible(); });
  expect(await works(omar.address, NEW)).toBe(true);

  // Colleagues too, from the staff list; the owner is told at their proved address.
  const teacher = await s.user("Tariq Teacher", "teacher");
  await proveEmail(teacher.id, own("tariq"));
  await signInAt(page, site.base, s.admin.email, PASSWORD);
  await page.goto(`${site.base}/admin/users`);
  const row = page.getByRole("row", { name: /Tariq Teacher/ });
  await expect(row).toContainText("Own email");
  expect(await page.locator("main").innerText()).not.toContain(own("tariq"));
  await row.getByText("Forgot password").click();
  await row.getByLabel(/^Reason/).fill("Lost phone");
  await row.getByRole("button", { name: "New password link" }).click();
  const teacherLink = `${site.base}${await page.getByTestId("recovery-link").getAttribute("href")}`;
  await asChild(browser, teacherLink, async (p) => { await choose(p, NEW); await expect(p.getByText("The new password is saved.")).toBeVisible(); });
  expect((await site.mail(own("tariq"), /Your password was changed/)).text).toContain("Office Admin at your school");
  for (const who of [omar.id, teacher.id]) expect(await db`select 1 from user_emails where user_id = ${who} and address not like ${`${s.run}%`}`).toHaveLength(0);
});

test("the office can't reach another school, and other staff can't do it at all", async () => {
  const clerk = await s.user("Clerk Kamal", "accountant");
  const may = async (issuer: number, target: number) => (await db<{ ok: boolean }[]>`select recovery_allowed('office', ${issuer}, ${target}) as ok`)[0].ok;
  const [root] = await db<{ id: number }[]>`select id from users where role = 'super_admin' and status = 'active' limit 1`;
  expect(await may(s.admin.id, omar.id)).toBe(true);
  expect(await may(s.admin.id, foreign.id)).toBe(false);
  expect(await may(s.admin.id, s.admin.id)).toBe(false);
  expect(await may(s.admin.id, root.id)).toBe(false);
  expect(await may(clerk.id, omar.id)).toBe(false);
  expect(await may(guardian.id, omar.id)).toBe(false);
  expect(await may(root.id, s.admin.id)).toBe(true);
  expect(await may(root.id, omar.id)).toBe(false);
});

test("the audit history shows who helped whom, why, and no link", async () => {
  const rows = await db<{ action: string; user_id: number; entity_id: string; details: Record<string, unknown> }[]>`
    select action, user_id, entity_id, details from audit_log where school_id = ${s.id} and action in ('account.recovery_started','account.recovery_completed') and entity_id in (${String(omar.id)}, ${String(zoya.id)}) order by id`;
  expect(rows[0]).toMatchObject({ action: "account.recovery_started", user_id: guardian.id, entity_id: String(zoya.id), details: { via: "guardian", studentId: zoya.studentId } });
  expect(rows[1]).toMatchObject({ action: "account.recovery_completed", user_id: zoya.id, details: { via: "guardian", helped_by: guardian.id } });
  expect(rows.filter((r) => r.entity_id === String(omar.id))).toMatchObject([
    { action: "account.recovery_started", user_id: s.admin.id, details: { via: "office", reason: "Forgot it, came with ID card" } },
    { action: "account.recovery_completed", user_id: omar.id, details: { via: "office", helped_by: s.admin.id } }]);
  expect(JSON.stringify(rows)).not.toMatch(/token|recover\?|@/);
  await signInAt(page, site.base, s.admin.email, PASSWORD);
  await page.goto(`${site.base}/admin/settings`);
  await expect(page.locator("main")).toContainText("account.recovery_completed");
});
