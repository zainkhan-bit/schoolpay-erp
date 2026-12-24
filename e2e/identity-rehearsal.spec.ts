/** The whole story in two schools, by hand: accounts, personal email, a guardian's help and a message to one class. Everyone has the same names in both schools. */
import { expect, test, type Page } from "@playwright/test";
import { PASSWORD, trackErrors } from "./helpers";
import { linkIn, mailSite, signInAt, type MailSite } from "./mail-server";
import { db, testSchool, type TestSchool } from "./test-school";

test.describe.configure({ mode: "serial" });
type Family = { school: TestSchool; studentId: number; brotherId: number; student: string; parent: string; librarian: string };
let site: MailSite, page: Page, errors: string[];
const f: Family[] = [];
const FIRST = "First-Password-2026", NEW = "Second-Password-2026";
const mine = (x: Family, n: string) => `${n}.${x.school.run}@home.test`;
const go = (path: string) => page.goto(`${site.base}${path}`);
const signIn = (id: string, password: string) => signInAt(page, site.base, id, password);
const submit = (name: string) => page.getByRole("button", { name, exact: true }).click();

async function activate(link: string) {
  await page.context().clearCookies();
  await page.goto(link.startsWith("http") ? link : `${site.base}${link}`);
  await page.fill("#password", FIRST);
  await page.fill("#confirm", FIRST);
  await Promise.all([page.waitForURL(/activated=1/), submit("Activate account")]);
}
/** Adds a personal email on My account, opens the link from the mailbox, and turns alerts to it on. */
async function proves(address: string, alerts: boolean) {
  await go("/account");
  await page.fill("#personal-address", address);
  await page.fill("#personal-password", FIRST);
  await submit("Send confirmation link");
  await page.goto(linkIn(await site.mail(address, /Confirm your personal email/)));
  await submit("Confirm this address");
  await expect(page.getByText("Personal email verified.")).toBeVisible();
  if (!alerts) return;
  await go("/account/notifications");
  await page.locator("input[name=email]").check();
  await submit("Save alert settings");
  await expect(page.getByText("Alert settings saved.")).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  const [a, b] = await Promise.all([testSchool("rehearsala", [[4, ["A"], 30]]), testSchool("rehearsalb", [[4, ["A"], 30]])]);
  site = await mailSite();
  for (const school of [a, b]) f.push({ school } as Family);
  page = await (await browser.newContext()).newPage();
  errors = trackErrors(page);
});
test.afterAll(() => site?.stop());

test("both offices admit two children, and create the family's and a colleague's accounts", async () => {
  test.setTimeout(100_000);
  for (const x of f) {
    await signIn(x.school.admin.email, PASSWORD);
    const admit = async (name: string) => {
      await go("/admin/students/new");
      await page.fill("#full_name", name);
      await page.fill("#date_of_birth", "2016-02-03");
      await page.selectOption("#section_id", String(x.school.section["4A"]));
      await page.fill("#guardian_name", "Amna Tester");
      await page.selectOption("#guardian_relationship", "Mother");
      await page.fill("#guardian_phone", "+92 300 5550099");
      await page.fill("#guardian_cnic", "35202-1234567-1");
      await page.locator("main form button[type=submit]").last().click();
      await expect.poll(async () => (await db`select 1 from students where school_id = ${x.school.id} and full_name = ${name}`).length).toBe(1);
      return (await db<{ id: number }[]>`select id from students where school_id = ${x.school.id} and full_name = ${name}`)[0].id;
    };
    x.studentId = await admit("Hina Tester");
    x.brotherId = await admit("Bilal Tester");
    expect((await db`select count(distinct guardian_id)::int as n from students where school_id = ${x.school.id} and id in (${x.studentId}, ${x.brotherId})`)[0].n).toBe(1);
    const account = async (label: string) => {
      await go(`/admin/students/${x.studentId}`);
      await page.locator("div.rounded-xl", { hasText: label }).first().getByRole("button", { name: "Create account" }).click();
      await page.waitForURL(/activation=/);
      return (await page.locator('a[href^="/activate?token="]').getAttribute("href"))!;
    };
    const links = [await account("Student account"), await account("Parent account")];
    await go("/admin/users/invite");
    await page.fill("#name", "Lubna Library");
    await page.fill("#email", mine(x, "lubna"));
    await page.selectOption("#role", "librarian");
    await Promise.all([page.waitForURL(/invited=\d+/), page.locator("main form button[type=submit]").click()]);
    x.librarian = mine(x, "lubna");
    for (const l of links) await activate(l);
    const invite = linkIn(await site.mail(x.librarian, /./));
    await page.context().clearCookies();
    await page.goto(invite);
    await page.fill("#password", FIRST);
    await page.fill("#confirm", FIRST);
    await page.locator("form button[type=submit]").click();
    await page.waitForURL((u) => !/reset-password|activate/.test(u.pathname));
    const address = async (id: number) => (await db<{ value: string }[]>`select value from user_identities where user_id = ${id}`)[0].value;
    const [ids] = await db<{ s: number; p: number }[]>`select s.user_id as s, g.user_id as p from students s join guardians g on g.id = s.guardian_id where s.id = ${x.studentId}`;
    x.student = await address(ids.s);
    x.parent = await address(ids.p);
  }
  expect(f[0].student).not.toBe(f[1].student);
});

test("a student, a guardian and an employee prove a personal email", async () => {
  test.setTimeout(100_000);
  for (const x of f) {
    await signIn(x.student, FIRST);
    await proves(mine(x, "hina"), true);
    await signIn(x.parent, FIRST);
    await proves(mine(x, "amna"), true);
    await signIn(x.librarian, FIRST);
    await proves(mine(x, "lubna"), false);
  }
  // An address has one owner: the other school's student can't take it, and nobody says whose it is.
  await signIn(f[1].student, FIRST);
  await go("/account");
  await page.getByText("Use a different address").click();
  await page.fill("#personal-address", mine(f[0], "hina"));
  await page.fill("#personal-password", FIRST);
  await submit("Send confirmation link");
  await expect(page.getByText("We sent a link to that address.")).toBeVisible();
  await site.settle();
  expect(site.mailsTo(mine(f[0], "hina")).at(-1)!.text).not.toContain("confirm-email?token");
});

test("a guardian helps their own child, and nobody in the other school", async ({ browser }) => {
  const [a, b] = f;
  await signIn(a.parent, FIRST);
  await go(`/parent/child/password?child=${b.studentId}`);
  await page.waitForURL(`${site.base}/parent/child`);
  await go(`/parent/child?child=${a.studentId}`);
  await page.getByRole("link", { name: "Help reset password" }).click();
  await page.fill("#password", FIRST);
  await submit("Make a password link");
  const link = (await page.getByTestId("recovery").getByRole("link").getAttribute("href"))!;
  const child = await (await browser.newContext()).newPage();
  await child.goto(link);
  await child.fill("#password", NEW);
  await child.fill("#confirm", NEW);
  await child.getByRole("button", { name: "Update password" }).click();
  await expect(child.getByText("The new password is saved.")).toBeVisible();
  await child.context().close();
  await site.mail(mine(a, "hina"), /password was changed/i);
  for (const [who, password] of [[a.student, NEW], [b.student, FIRST]]) { await signIn(who, password); expect(page.url()).not.toContain("/login"); }
  await signIn(b.student, NEW);
  await expect(page).toHaveURL(/error=/);
});

test("an employee resets their own password by email", async () => {
  const [a] = f;
  await page.context().clearCookies();
  await go("/forgot-password");
  await page.fill("#email", a.librarian);
  await submit("Send reset link");
  await page.goto(linkIn(await site.mail(mine(a, "lubna"), /reset/i)));
  await page.fill("#password", NEW);
  await page.fill("#confirm", NEW);
  await submit("Update password");
  await signIn(a.librarian, NEW);
  expect(page.url()).not.toContain("error=");
});

test("one school writes to one class, and only its own people hear it", async () => {
  const [a, b] = f, before = site.inbox.length;
  await signIn(a.school.admin.email, PASSWORD);
  await db`insert into notification_templates (school_id, key, name, channel, body) values (${a.school.id}, 'visit', 'Museum visit', 'email', 'Dear {{guardian_name}}, the fee is Rs 777.')`;
  await go(`/admin/notifications?channel=email&audience=class_all&section_id=${a.school.section["4A"]}`);
  await page.selectOption("#schedule", "now");
  await submit("Schedule notification");
  await page.waitForURL(/sent=/);
  await site.flush();
  await site.settle();
  const mails = site.inbox.slice(before);
  expect(mails.map((m) => m.to).sort()).toEqual([mine(a, "amna"), mine(a, "hina")]);
  for (const m of mails) expect(m.text).not.toContain("777");
  expect(await db`select 1 from notifications n join users u on u.id = n.user_id where u.school_id = ${b.school.id} and n.title = 'Museum visit'`).toHaveLength(0);
  await signIn(a.parent, FIRST);
  await go("/notifications");
  await expect(page.locator("main")).toContainText("Museum visit");
  await expect(page.locator("main")).toContainText("Rs 777");
});

test("records and settings of the two schools stay apart, and the history is complete", async () => {
  const [a, b] = f;
  await signIn(a.school.admin.email, PASSWORD);
  await go(`/admin/students/${b.studentId}`);
  await expect(page.locator("#accounts")).toHaveCount(0);
  await go("/admin/notifications");
  await page.locator('#alerts input[name="email"]').uncheck();
  await submit("Save channels");
  await expect(page.getByText("Alert channels saved.")).toBeVisible();
  const before = site.inbox.length;
  await db`insert into notifications (user_id, title) select user_id, 'Results published' from students where id in (${a.studentId}, ${b.studentId})`;
  await site.flush();
  await site.settle();
  expect(site.inbox.slice(before).map((m) => m.to)).toEqual([mine(b, "hina")]);

  for (const x of f) {
    const log = await db<{ action: string; details: unknown }[]>`select action, details from audit_log where school_id = ${x.school.id}`;
    const text = JSON.stringify(log);
    for (const n of ["hina", "amna"]) expect(text).not.toContain(mine(x, n));
    expect(text).not.toMatch(/token=|[A-Za-z0-9_-]{43}/);
  }
  const actions = async (x: Family) => (await db<{ action: string }[]>`select distinct action from audit_log where school_id = ${x.school.id}`).map((r) => r.action);
  expect(await actions(a)).toEqual(expect.arrayContaining(["account.student_created", "account.parent_created", "notification.scheduled", "auth.password_reset"]));
  expect(await actions(b)).not.toContain("notification.scheduled");
  expect(errors).toEqual([]);
});
