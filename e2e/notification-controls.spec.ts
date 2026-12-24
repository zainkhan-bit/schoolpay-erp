/** Where alerts go: each person's own choice of personal email, school mailbox, both or neither, and what staff can see of it. */
import { createSocket, type Socket } from "node:dgram";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { PASSWORD, trackErrors } from "./helpers";
import { linkIn, mailSite, proveEmail, signInAt, type MailSite } from "./mail-server";
import { db, testSchool, type TestSchool } from "./test-school";

test.describe.configure({ mode: "serial" });
/** A name server with one TXT record, or none. */
let record: string | null = null, dns: Socket;
async function nameServer() {
  dns = createSocket("udp4");
  dns.on("message", (q, from) => {
    let end = 12;
    while (q[end]) end += q[end] + 1;
    const text = Buffer.from(record ?? ""), head = Buffer.from(q.subarray(0, 12));
    head.writeUInt16BE(0x8180, 2); head.writeUInt16BE(record ? 1 : 0, 6); head.writeUInt32BE(0, 8);
    const answer = record ? Buffer.concat([Buffer.from([0xc0, 12, 0, 16, 0, 1, 0, 0, 0, 5, 0, text.length + 1, text.length]), text]) : Buffer.alloc(0);
    dns.send(Buffer.concat([head, q.subarray(12, end + 5), answer]), from.port, from.address);
  });
  await new Promise<void>((r) => dns.bind(0, "127.0.0.1", r));
  return `127.0.0.1:${(dns.address() as AddressInfo).port}`;
}

let site: MailSite, s: TestSchool, other: TestSchool, page: Page, errors: string[], domain: string;
type Person = { id: number; email: string; name: string };
const who: Record<string, Person> = {};
const own = (n: string) => `${n.toLowerCase()}.${s.run}@home.test`, box = (n: string) => `${n.toLowerCase()}@students.${domain}`;
async function pupil(school: TestSchool, name: string, section: string, roll: number, account = true) {
  const id = await school.addStudent(name, section, roll);
  if (!account) return;
  who[name] = await school.user(`${name} Tester`, "student");
  await db`update students set user_id = ${who[name].id} where id = ${id}`;
}
const choose = (name: string, email: boolean, mailbox: boolean) =>
  db`insert into notification_settings (user_id, email, mailbox) values (${who[name].id}, ${email}, ${mailbox}) on conflict (user_id) do update set email = excluded.email, mailbox = excluded.mailbox`;
const as = (p: Person) => signInAt(page, site.base, p.email, PASSWORD);
/** Everything that arrived since, as sorted addresses. */
async function arrived(act: () => Promise<unknown>) {
  const before = site.inbox.length;
  await act();
  await site.flush();
  await site.settle();
  return site.inbox.slice(before);
}
const to = (mails: { to: string }[]) => mails.map((m) => m.to).sort();
const update = (name: string, title: string, body = "", link = "/notifications") => db`insert into notifications (user_id, title, body, link) values (${who[name].id}, ${title}, ${body}, ${link})`;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(60_000);
  site = await mailSite({ DOMAIN_CHECK_DNS: await nameServer() });
  s = await testSchool("alerts", [[4, ["A", "B"], 20]]);
  other = await testSchool("alertsb", [[4, ["A"], 20]]);
  domain = `${s.run}.edu.test`;
  for (const [i, n] of ["Personal", "Mailbox", "Both", "Quiet", "Same", "Unproved"].entries()) await pupil(s, n, "4A", i + 1);
  await pupil(s, "Paper", "4A", 7, false);
  await pupil(s, "Nextdoor", "4B", 1);
  await pupil(other, "Stranger", "4A", 1);
  for (const n of ["Personal", "Both", "Quiet", "Same", "Nextdoor", "Stranger"]) await proveEmail(who[n].id, own(n));
  await db`insert into user_emails (user_id, kind, address) values (${who.Unproved.id}, 'personal', ${own("Unproved")})`;
  for (const n of ["Unproved", "Nextdoor", "Stranger"]) await choose(n, true, false);
  await db`insert into notification_templates (school_id, key, name, channel, body) values (${s.id}, 'trip', 'School trip on Friday', 'email', 'Dear {{student_name}}, bring Rs 1,500 for the trip.')`;
  page = await (await browser.newContext()).newPage();
  errors = trackErrors(page);
});
test.afterAll(async () => { site?.stop(); dns?.close(); await page?.close(); });

test("without school mailboxes: in-app only by default, and the page says what each address is", async () => {
  await as(who.Quiet);
  await page.goto(`${site.base}/account/notifications`);
  await expect(page.getByTestId("to-email")).toContainText("Verified");
  await expect(page.locator("input[name=email]")).not.toBeChecked();
  await expect(page.getByTestId("to-mailbox")).toContainText("Not available");
  await expect(page.getByTestId("to-mailbox")).toContainText("login ID is only for signing in");
  await expect(page.locator("input[name=mailbox]")).toBeDisabled();
  await expect(page.locator("#mailbox")).toHaveCount(0);
  expect(to(await arrived(() => update("Quiet", "Fee voucher issued", "Rs 9,000", "/student/fees")))).toEqual([]);
  expect(await db`select 1 from notifications where user_id = ${who.Quiet.id}`).toHaveLength(1);

  // An address nobody proved gets nothing, although the switch was on, and saving the page keeps that choice for later.
  expect(to(await arrived(() => update("Unproved", "Fee voucher issued")))).toEqual([]);
  await as(who.Unproved);
  await page.goto(`${site.base}/account/notifications`);
  await expect(page.getByTestId("to-email")).toContainText("Not verified");
  await expect(page.locator("input[name=email]")).toBeDisabled();
  await page.getByRole("button", { name: "Save alert settings" }).click();
  await expect(page.getByText("Alert settings saved.")).toBeVisible();
  expect((await db`select email, mailbox from notification_settings where user_id = ${who.Unproved.id}`)[0]).toEqual({ email: true, mailbox: false });
});

test("a school connects the mailboxes it already has by proving its domain", async () => {
  await as(s.admin);
  await page.goto(`${site.base}/admin/settings/identity`);
  await expect(page.locator("#mailboxes")).toContainText("Not used");
  await page.fill("#email_domain", domain);
  await page.getByRole("button", { name: "Save identity settings" }).click();
  await expect(page.getByText("Saved. New admissions")).toBeVisible();
  await page.selectOption("#provider", "google");
  await page.locator("#mailboxes").getByRole("button", { name: "Save" }).click();
  await expect(page.locator("#mailboxes")).toContainText("Domain not verified");
  const wanted = await page.getByTestId("domain-record").innerText();
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(page.locator("#mailboxes")).toContainText("The record is not there yet");
  record = "schoolpay-verification=somebody-else";
  await page.goto(`${site.base}/admin/settings/identity`);
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(page.locator("#mailboxes")).toContainText("The record is not there yet");
  record = wanted;
  await page.goto(`${site.base}/admin/settings/identity`);
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(page.locator("#mailboxes")).toContainText("Domain verified");
  expect((await db`select email_domain_verified_at as at from schools where id = ${other.id}`)[0].at).toBeNull();
});

test("a person adds a school mailbox, only on the school's domain, and confirms it", async () => {
  await as(who.Mailbox);
  await page.goto(`${site.base}/account/notifications`);
  const card = page.locator("#mailbox");
  const ask = async (address: string) => { await page.fill("#mailbox-address", address); await page.fill("#mailbox-password", PASSWORD); await page.getByRole("button", { name: "Send confirmation link" }).click(); };
  for (const wrong of ["me@gmail.test", `me@evil${domain}`, `me@${domain}.evil.test`]) {
    await page.reload();
    await ask(wrong);
    await expect(card).toContainText("on your school’s own email domain");
  }
  await ask(box("Mailbox"));
  const link = linkIn(await site.mail(box("Mailbox"), /./));
  await page.goto(`${site.base}/account/notifications`);
  await expect(page.getByTestId("to-mailbox")).toContainText("Not verified");
  await expect(page.locator("input[name=mailbox]")).toBeDisabled();
  await page.goto(link);
  await page.getByRole("button", { name: "Confirm this address" }).click();
  await page.waitForURL(/mailbox=1/);
  await expect(page.getByTestId("to-mailbox")).toContainText("Verified");
  await page.locator("input[name=mailbox]").check();
  await page.getByRole("button", { name: "Save alert settings" }).click();
  await expect(page.getByText("Alert settings saved.")).toBeVisible();
  // It is for alerts: it is neither a recovery address nor the personal one.
  expect((await db`select contact_email(${who.Mailbox.id}) as c, has_recovery_email(${who.Mailbox.id}) as r`)[0].r).toBe(false);

  await proveEmail(who.Both.id, box("Both"), "mailbox");
  await proveEmail(who.Same.id, own("Same"), "mailbox");
});

test("every choice reaches exactly the chosen addresses, once each", async () => {
  // The same address for both: allowed on the school's domain only, so this person's personal address is the mailbox.
  await db`update user_emails set address = ${box("Same")} where user_id = ${who.Same.id}`;
  const cases: [string, boolean, boolean, string[]][] = [
    ["Personal", true, false, [own("Personal")]], ["Mailbox", false, true, [box("Mailbox")]], ["Both", true, true, [box("Both"), own("Both")].sort()],
    ["Both", true, false, [own("Both")]], ["Both", false, true, [box("Both")]], ["Both", false, false, []],
    ["Quiet", false, false, []], ["Same", true, true, [box("Same")]], ["Same", false, true, [box("Same")]], ["Same", true, false, [box("Same")]],
  ];
  for (const [name, email, mailbox, expected] of cases) {
    await choose(name, email, mailbox);
    const got = await arrived(() => update(name, "Fee voucher issued: Rs 9,000 for March", "Tuition Rs 9,000", "/student/fees"));
    expect(to(got), `${name} ${email} ${mailbox}`).toEqual(expected);
    for (const m of got) {
      expect(m.subject + m.text).not.toMatch(/9,000|March|Tuition/);
      expect(m.text).toContain(`${site.base}/student/fees`);
      expect(m.text).toContain("/account/notifications");
    }
  }
  // Topics still count.
  await db`update notification_settings set email_categories = '{results}' where user_id = ${who.Personal.id}`;
  expect(to(await arrived(() => update("Personal", "Fee voucher issued")))).toEqual([]);
  expect(to(await arrived(() => update("Personal", "Results published")))).toEqual([own("Personal")]);
  await db`update notification_settings set email_categories = null where user_id = ${who.Personal.id}`;
  await choose("Both", true, true);
  await choose("Same", true, true);
});

test("staff write to one class: accounts of that class, by each person's choice, with totals only", async () => {
  await as(s.admin);
  await page.goto(`${site.base}/admin/notifications?channel=email&audience=class_students&section_id=${s.section["4A"]}`);
  await expect(page.getByTestId("notif-reach")).toContainText("1 without an active account");
  await expect(page.getByTestId("notif-reach")).toContainText("4 also turned on Email");
  await page.selectOption("#schedule", "now");
  const got = await arrived(async () => { await page.getByRole("button", { name: "Schedule notification" }).click(); await page.waitForURL(/sent=/); });
  expect(to(got)).toEqual([own("Personal"), box("Mailbox"), box("Both"), own("Both"), box("Same")].sort());
  for (const m of got) expect(m.subject + m.text).not.toContain("1,500");
  // Sent again by mistake: nobody hears it twice.
  await page.goto(`${site.base}/admin/notifications?channel=email&audience=class_students&section_id=${s.section["4A"]}`);
  await page.selectOption("#schedule", "now");
  expect(await arrived(async () => { await page.getByRole("button", { name: "Schedule notification" }).click(); await page.waitForURL(/error=again/); })).toEqual([]);
  const told = await db<{ name: string; body: string }[]>`select u.name, n.body from notifications n join users u on u.id = n.user_id where n.title = 'School trip on Friday' order by u.name`;
  expect(told.map((t) => t.name.split(" ")[0])).toEqual(["Both", "Mailbox", "Personal", "Quiet", "Same", "Unproved"]);
  expect(told[0].body).toContain("Rs 1,500");

  await page.goto(`${site.base}/admin/notifications`);
  await expect(page.locator("main")).toContainText("6 of 7 in the app · Email: 4 sent");
  await expect(page.getByTestId("delivery-log")).toContainText("School trip on Friday");
  const html = await page.content();
  for (const n of ["Personal", "Both", "Same", "Mailbox"]) { expect(html).not.toContain(own(n)); expect(html).not.toContain(box(n)); }
});

test("a class of another school can't be written to", async () => {
  await as(s.admin);
  await page.goto(`${site.base}/admin/notifications?channel=email&audience=class_students`);
  await page.locator("#section_id").evaluate((el, id) => { const o = new Option("x", String(id)); el.appendChild(o); (el as HTMLSelectElement).value = String(id); }, other.section["4A"]);
  await page.selectOption("#schedule", "now");
  const got = await arrived(async () => { await page.getByRole("button", { name: "Schedule notification" }).click(); await page.waitForURL(/error=section_id/); });
  expect(got).toEqual([]);
  expect(await db`select 1 from notifications where user_id = ${who.Stranger.id}`).toHaveLength(0);
  expect(await db`select 1 from notification_jobs where section_id = ${other.section["4A"]}`).toHaveLength(0);
});

test("a choice made after queueing still counts, and a refusal shows no address to staff", async () => {
  await update("Personal", "Results published");
  await choose("Personal", false, false);
  expect(to(await arrived(async () => {}))).toEqual([]);
  expect((await db`select status from notification_deliveries where user_id = ${who.Personal.id} order by id desc limit 1`)[0].status).toBe("skipped");
  await choose("Personal", true, false);
  await db`update notification_deliveries set status = 'failed', error = ${`550 <${own("Personal")}> unknown user`} where id = (select max(id) from notification_deliveries where user_id = ${who.Personal.id})`;
  await as(s.admin);
  await page.goto(`${site.base}/admin/notifications`);
  await expect(page.getByTestId("delivery-log")).toContainText("1 failed");
  expect(await page.content()).not.toContain(own("Personal"));
});

test("with email off for the school nothing routine is sent, and a password reset still arrives", async () => {
  await db`insert into school_settings (school_id, key, value) values (${s.id}, 'notifications', ${db.json({ email: false, whatsapp: true })}) on conflict (school_id, key) do update set value = excluded.value`;
  expect(to(await arrived(() => Promise.all(["Personal", "Mailbox", "Both"].map((n) => update(n, "Results published")))))).toEqual([]);
  expect(to(await arrived(() => update("Stranger", "Results published")))).toEqual([own("Stranger")]);
  await as(who.Quiet);
  await page.goto(`${site.base}/account/notifications`);
  await expect(page.locator("main")).toContainText("Your school has turned email alerts off");
  // Quiet also has every routine email switched off.
  await page.context().clearCookies();
  await page.goto(`${site.base}/forgot-password`);
  await page.fill("#email", who.Quiet.email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("If this account exists")).toBeVisible();
  expect(linkIn(await site.mail(own("Quiet"), /reset/i))).toContain(site.base);
  await db`delete from school_settings where school_id = ${s.id} and key = 'notifications'`;
});

test("when the school's domain changes, its mailboxes stop until the new one is proved", async () => {
  await as(s.admin);
  await page.goto(`${site.base}/admin/settings/identity`);
  await page.fill("#email_domain", `new-${domain}`);
  await page.getByRole("button", { name: "Save identity settings" }).click();
  await expect(page.locator("#mailboxes")).toContainText("Domain not verified");
  expect(await page.getByTestId("domain-record").innerText()).not.toBe(record);
  expect(to(await arrived(() => update("Both", "Results published")))).toEqual([own("Both")]);
  expect(to(await arrived(() => update("Mailbox", "Results published")))).toEqual([]);
});

test("the website's own role can't read alert addresses", async () => {
  const [r] = await db`select has_table_privilege('schoolpay_app', 'alert_addresses', 'select') as can`;
  expect(r.can).toBe(false);
  expect(errors).toEqual([]);
});
