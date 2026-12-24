/** School sign-in IDs stay what they are; a personal email counts only after its owner opened the link. */
import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { PASSWORD, trackErrors } from "./helpers";
import { linkIn, mailSite, proveEmail, signInAt, type MailSite } from "./mail-server";
import { db, testSchool, type TestSchool } from "./test-school";

test.describe.configure({ mode: "serial" });
let site: MailSite, s: TestSchool, other: TestSchool, page: Page, errors: string[];
let staff: { id: number; email: string; name: string }, student: { id: number; uid: string; address: string };
const own = (n: string) => `${s.run}-${n}@home.test`;
const emails = (id: number) => db<{ kind: string; address: string; verified: boolean }[]>`select kind, address, verified_at is not null as verified from user_emails where user_id = ${id} order by verified_at nulls last`;
const card = () => page.getByTestId("account-emails");
/** The hourly and the 60-second limits count links in the database: age them. */
const later = (id: number) => db`update auth_tokens set created_at = created_at - interval '2 hours' where user_id = ${id}`;

async function ask(address: string, password = PASSWORD) {
  await page.goto(`${site.base}/account`);
  await expect(card()).toBeVisible();
  if (!(await page.locator("#personal-address").isVisible())) await page.getByText(/Use a different address|Add a personal email/).click();
  await page.fill("#personal-address", address);
  await page.fill("#personal-password", password);
  await page.getByRole("button", { name: "Send confirmation link" }).click();
}
const asked = async (address: string) => { await ask(address); await expect(page.getByText("We sent a link to that address.")).toBeVisible(); };
const confirm = async (link: string) => { await page.goto(link); await page.getByRole("button", { name: "Confirm this address" }).click(); };

test.beforeAll(async ({ browser }) => {
  [s, other, site] = await Promise.all([testSchool("pmail", [[4, ["A"], 30]]), testSchool("pmailb", [[4, ["A"], 30]]), mailSite()]);
  staff = await s.user("Sana Staff", "librarian");
  const id = await s.addStudent("Zoya", "4A", 1);
  const u = await s.user("Zoya Tester", "student");
  await db`update students set user_id = ${u.id} where id = ${id}`;
  const [{ address }] = await db<{ address: string }[]>`select assign_institutional_email(${u.id}) as address`;
  await db`update users set email = ${address} where id = ${u.id}`;
  await db`select assign_institutional_email(${staff.id})`;
  const [{ uid }] = await db<{ uid: string }[]>`select l.uid from students st join learners l on l.id = st.learner_id where st.id = ${id}`;
  student = { id: u.id, uid, address };
  page = await (await browser.newContext()).newPage();
  errors = trackErrors(page);
});
test.afterAll(() => { site?.stop(); expect(errors).toEqual([]); });

test("existing sign-in names keep working", async () => {
  const [{ value }] = await db<{ value: string }[]>`select value from user_identities where user_id = ${staff.id}`;
  for (const id of [student.uid, student.address, staff.email, value]) {
    await signInAt(page, site.base, id, PASSWORD);
    expect(new URL(page.url()).pathname, id).toMatch(/^\/(student|library)/);
  }
});

test("a student adds a personal email, and it counts only after the link is confirmed", async () => {
  await signInAt(page, site.base, student.uid, PASSWORD);
  await expect(page.getByText("Verify a personal email")).toBeVisible();
  await page.goto(`${site.base}/account`);
  await expect(card()).toContainText(student.uid);
  await expect(card()).toContainText(student.address);
  await expect(card()).toContainText("It is not a mailbox");
  await expect(card()).toContainText("Not added");
  // The school's own login and wrong passwords are refused.
  await ask(student.address);
  await expect(page.getByText("That is your school sign-in ID")).toBeVisible();
  await ask(own("zoya"), "wrong-password-1");
  await expect(page.getByText("Your password is incorrect.")).toBeVisible();
  expect(await emails(student.id)).toEqual([]);

  await asked(own("zoya"));
  const mail = await site.mail(own("zoya"), /Confirm your personal email/), link = linkIn(mail);
  await page.goto(`${site.base}/account`);
  await expect(card()).toContainText("Waiting for confirmation");
  // Opening the link, as a mail scanner does, changes nothing.
  await page.goto(link);
  await expect(page.getByText(own("zoya"))).toBeVisible();
  expect(await emails(student.id)).toEqual([{ kind: "personal", address: own("zoya"), verified: false }]);
  await page.getByRole("button", { name: "Confirm this address" }).click();
  await expect(page.getByText("Personal email verified.")).toBeVisible();
  await expect(card()).toContainText("Verified");
  await page.goto(`${site.base}/student`);
  await expect(page.getByText("Verify a personal email")).toHaveCount(0);

  // Once only.
  await page.goto(link);
  await expect(page.getByText("already used")).toBeVisible();
  // The proved address signs in as well, and the school ID still does.
  for (const id of [own("zoya"), student.uid]) { await signInAt(page, site.base, id, PASSWORD); expect(page.url()).toContain("/student"); }
});

test("a new address replaces the old one only when it is proved, and the old one is told", async () => {
  // A reset link and a code that already went to the old address.
  const secret = `${s.run}-old-reset`;
  await later(student.id);
  await asked(own("zoya2"));
  await db`insert into auth_tokens (user_id, kind, token, expires_at, email) values (${student.id}, 'reset', ${createHash("sha256").update(secret).digest("hex")}, now() + interval '30 minutes', ${own("zoya")})`;
  expect(await emails(student.id)).toEqual([{ kind: "personal", address: own("zoya"), verified: true }, { kind: "personal", address: own("zoya2"), verified: false }]);
  await page.goto(`${site.base}/account`);
  await expect(card()).toContainText(`${own("zoya")} stays in use`);
  await confirm(linkIn(await site.mail(own("zoya2"), /Confirm/)));
  await expect(page.getByText("Personal email verified.")).toBeVisible();
  expect(await emails(student.id)).toEqual([{ kind: "personal", address: own("zoya2"), verified: true }]);
  const told = await site.mail(own("zoya"), /personal email was changed/);
  expect(told.raw).not.toContain(own("zoya2"));
  await page.goto(`${site.base}/reset-password?token=${secret}`);
  expect(page.url()).toContain("/reset-password/expired");
  await signInAt(page, site.base, own("zoya"), PASSWORD);
  expect(page.url()).toContain("error=invalid");
});

test("links expire, a resend replaces the earlier link, and resends are limited", async () => {
  await signInAt(page, site.base, staff.email, PASSWORD);
  await asked(own("sana"));
  const first = linkIn(await site.mail(own("sana"), /Confirm/));
  await page.goto(`${site.base}/account`);
  await page.getByRole("button", { name: "Send the link again" }).click();
  await expect(page.getByText(/ask for another one in \d+ seconds/)).toBeVisible();
  await db`update auth_tokens set created_at = created_at - interval '61 seconds' where user_id = ${staff.id}`;
  await page.getByRole("button", { name: "Send the link again" }).click();
  await expect(page.getByText("We sent a link to that address.")).toBeVisible();
  await expect.poll(() => site.mailsTo(own("sana")).length).toBe(2);
  const second = linkIn(site.mailsTo(own("sana"))[1]);
  await page.goto(first);
  await expect(page.getByText("replaced by a newer one")).toBeVisible();
  await db`update auth_tokens set expires_at = now() - interval '1 second' where user_id = ${staff.id} and used_at is null`;
  await page.goto(second);
  await expect(page.getByText("has expired")).toBeVisible();
  // Never confirmed: nothing about the account changed.
  expect(await emails(staff.id)).toEqual([{ kind: "personal", address: own("sana"), verified: false }]);
  await signInAt(page, site.base, own("sana"), PASSWORD);
  expect(page.url()).toContain("error=invalid");
  // Six in an hour, however they are asked for.
  await signInAt(page, site.base, staff.email, PASSWORD);
  for (let i = 0; i < 4; i++) await asked(own(`sana${i}`));
  await ask(own("sana9"));
  await expect(page.getByText("Too many links were sent.")).toBeVisible();
  await page.goto(`${site.base}/account`);
  await page.getByRole("button", { name: "Don’t use this address" }).click();
  await expect(page.getByText("That address was removed.")).toBeVisible();
  expect(await emails(staff.id)).toEqual([]);
});

test("two people ask for one address: the first to prove it gets it, and nobody learns whose it is", async ({ browser }) => {
  const [a, b] = [await s.user("First Asker", "teacher"), await other.user("Second Asker", "teacher")], shared = own("shared");
  await signInAt(page, site.base, a.email, PASSWORD);
  await asked(shared);
  const linkA = linkIn(await site.mail(shared, /Confirm/));
  const context = await browser.newContext(), pageA = page;
  page = await context.newPage();
  await signInAt(page, site.base, b.email, PASSWORD);
  await asked(shared);
  await expect.poll(() => site.mailsTo(shared).length).toBe(2);
  const linkB = linkIn(site.mailsTo(shared)[1]);
  // Somebody else's link does nothing in this account.
  await page.goto(linkA);
  await expect(page.getByText("belongs to a different account")).toBeVisible();
  await pageA.goto(linkA);
  await pageA.getByRole("button", { name: "Confirm this address" }).click();
  await expect(pageA.getByText("Personal email verified.")).toBeVisible();
  await confirm(linkB);
  await expect(page.getByText("can’t be used for your account")).toBeVisible();
  expect(await emails(b.id)).toEqual([{ kind: "personal", address: shared, verified: false }]);
  expect(await emails(a.id)).toEqual([{ kind: "personal", address: shared, verified: true }]);
  // An address that is taken gets the same answer. Its owner gets a note without a link.
  await later(b.id);
  await asked(shared);
  expect((await site.mail(shared, /already in use/)).text).not.toMatch(/https?:/);
  // Nor can an account be created with it.
  await expect(db`insert into users (school_id, name, email, password_hash, role) values (${other.id}, 'Copy', ${shared}, 'x', 'teacher')`).rejects.toThrow(/belongs to another account/);
  await context.close();
  page = pageA;
});

test("a signed-out person keeps the link through sign-in", async () => {
  const c = await s.user("Late Lina", "teacher");
  await signInAt(page, site.base, c.email, PASSWORD);
  await asked(own("lina"));
  const link = linkIn(await site.mail(own("lina"), /Confirm/));
  await page.context().clearCookies();
  await page.goto(link);
  await page.getByRole("link", { name: "Sign in to continue" }).click();
  await page.fill("#email", c.email);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await page.getByRole("button", { name: "Confirm this address" }).click();
  await expect(page.getByText("Personal email verified.")).toBeVisible();
  // The address the account was created with is told as well.
  await site.mail(c.email, /personal email was changed/);
});

test("the audit history has the changes without addresses, codes or links", async () => {
  const rows = await db<{ action: string; details: string }[]>`select action, details::text from audit_log where user_id = ${student.id} and action like 'account.personal_email%' order by id`;
  expect(rows.map((r) => r.action)).toEqual(["account.personal_email_requested", "account.personal_email_verified", "account.personal_email_requested", "account.personal_email_verified"]);
  expect(rows.map((r) => r.details).join()).not.toMatch(/@|token|link/);
});

test("nobody else reads or changes a person's addresses, in or outside the school", async () => {
  await proveEmail(other.admin.id, own("other-admin"));
  for (const who of [s.admin, other.admin]) {
    const token = `${s.run}-${who.id}`, id = createHash("sha256").update(token).digest("hex");
    await db`insert into sessions (id, user_id, expires_at) values (${id}, ${who.id}, now() + interval '5 minutes')`;
    await db.begin(async (tx) => {
      await tx`set local role schoolpay_app`;
      await tx`select app_enter_session(${id})`;
      expect(await tx`select 1 from user_emails where user_id = ${student.id}`).toHaveLength(0);
      expect((await tx`update user_emails set address = 'taken@home.test' where user_id = ${student.id}`).count).toBe(0);
      expect((await tx`delete from user_emails where user_id = ${student.id}`).count).toBe(0);
      expect((await tx`select contact_email(${student.id}) as a`)[0].a).toBeNull();
      expect((await tx`select has_recovery_email(${student.id}) as a`)[0].a).toBe(who.id === s.admin.id);
    });
    await expect(db.begin(async (tx) => {
      await tx`set local role schoolpay_app`;
      await tx`select app_enter_session(${id})`;
      await tx`insert into user_emails (user_id, kind, address, verified_at) values (${student.id}, 'personal', 'planted@home.test', now())`;
    })).rejects.toThrow(/row-level security/);
  }
});
