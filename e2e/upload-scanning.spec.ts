/** Uploads wait in quarantine: nothing opens before the scan is clean, and a scanner that fails never lets a file through. */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { signIn } from "./helpers";
import { db, testSchool, type TestSchool } from "./test-school";

test.describe.configure({ mode: "serial" });
const EICAR = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE", "!$H+H*"].join("");
const pdf = (name: string, text = "") => ({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4\n${text}\n%%EOF`) });
const as = async (browser: Browser, email: string) => { const p = await (await browser.newContext()).newPage(); await signIn(p, email); return p; };
let a: TestSchool, b: TestSchool, admin: Page, ref = "";
type Row = { id: number; file: number; file_name: string; status: string; attempts: number };
const uploads = () => db<Row[]>`select u.id::int, f.id as file, u.file_name, u.status, u.attempts from uploads u join application_files f on f.upload_id = u.id where u.school_id = ${a.id} order by f.id`;
const named = async (name: string) => (await uploads()).find((u) => u.file_name === name)!;
const open = async (page: Page, name: string) => (await page.request.get(`/admin/admissions/${ref}/files/${(await named(name)).file}`)).status();
const scan = (page: Page) => page.request.get("/api/cron/uploads", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
const due = () => db`update uploads set next_try_at = now() where school_id = ${a.id} and status = 'pending'`;

async function apply(page: Page, files: ReturnType<typeof pdf>[]) {
  await page.goto(`/apply?school=${a.run}`);
  for (const [id, v] of Object.entries({ student_name: "Scan Child", date_of_birth: "2016-04-12", guardian_name: "Scan Parent", guardian_relationship: "Mother", guardian_contact: `scan-${Date.now()}@e2e.test` })) await page.fill(`#${id}`, v);
  await page.selectOption("#gender", "female");
  await page.selectOption("#class_id", String(a.cls[5]));
  await page.check('input[name="consent"]');
  await page.setInputFiles("#documents", files);
  await page.click('button:has-text("Submit application")');
}

test.beforeAll(async ({ browser }) => {
  a = await testSchool("scan", [[5, ["A"], 30]]);
  b = await testSchool("scanother", [[5, ["A"], 30]]);
  admin = await as(browser, a.admin.email);
});

test("a mislabelled and an oversized file are refused before anything is stored", async ({ page }) => {
  await apply(page, [{ name: "letter.pdf", mimeType: "application/pdf", buffer: Buffer.from("<script>alert(1)</script>") }]);
  await expect(page.getByText("Upload up to 3 PDF, JPG or PNG files")).toBeVisible();
  // The browser says so at once; the server says so to a client that skips the page's check.
  const big = { name: "big.pdf", mimeType: "application/pdf", buffer: Buffer.concat([Buffer.from("%PDF-1.4"), Buffer.alloc(2 * 1024 * 1024)]) };
  await apply(page, [big]);
  expect(await page.locator("#documents").evaluate((el: HTMLInputElement) => el.validationMessage)).toContain("larger than 2 MB");
  await page.locator("#documents").evaluate((el: HTMLInputElement) => el.setCustomValidity(""));
  await page.click('button:has-text("Submit application")');
  await expect(page.getByText("Upload up to 3 PDF, JPG or PNG files")).toBeVisible();
  expect(await db`select 1 from applications where school_id = ${a.id}`).toHaveLength(0);
});

test("only the clean document opens; blocked and waiting ones don't", async ({ page, browser }) => {
  await apply(page, [pdf("birth.pdf", "birth certificate"), pdf("virus.pdf", EICAR), pdf("slow.pdf", "SIMULATE-SLOW")]);
  await page.waitForURL(/sent=/);
  ref = new URL(page.url()).searchParams.get("sent")!;
  await expect.poll(async () => (await uploads()).map((u) => u.status), { timeout: 15_000 }).toEqual(["clean", "blocked", "pending"]);
  await expect.poll(async () => (await named("slow.pdf")).attempts).toBe(1);
  expect([await open(admin, "birth.pdf"), await open(admin, "virus.pdf"), await open(admin, "slow.pdf")]).toEqual([200, 403, 423]);
  const file = await admin.request.get(`/admin/admissions/${ref}/files/${(await named("birth.pdf")).file}`);
  expect((await file.body()).toString()).toContain("birth certificate");
  await admin.goto(`/admin/admissions/${ref}`);
  await expect(admin.getByRole("link", { name: "birth.pdf" })).toBeVisible();
  for (const [name, label] of [["virus.pdf", "Blocked"], ["slow.pdf", "Pending scan"]]) {
    await expect(admin.getByRole("listitem").filter({ hasText: name })).toContainText(label);
    await expect(admin.getByRole("link", { name })).toHaveCount(0);
  }
  // The same addresses for the wrong people.
  const other = await as(browser, b.admin.email), teacher = await as(browser, (await a.teacher("Scan Teacher", "5A")).email);
  expect(await open(other, "birth.pdf")).toBe(404);
  expect(await open(teacher, "birth.pdf")).toBe(403);
  expect(await open(page, "birth.pdf")).toBe(403);
});

test("a scanner that doesn't answer is tried again up to a limit, then staff decide", async () => {
  const id = (await named("slow.pdf")).id;
  await db`update uploads set attempts = 7 where id = ${id}`;
  await due();
  expect((await scan(admin)).status()).toBe(200);
  expect(await named("slow.pdf")).toMatchObject({ status: "failed", attempts: 8 });
  expect(await open(admin, "slow.pdf")).toBe(423);
  await admin.goto("/admin/uploads?status=failed");
  await expect(admin.getByRole("row").filter({ hasText: "slow.pdf" })).toContainText("did not answer in time");
  expect((await new AxeBuilder({ page: admin }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map((v) => v.id)).toEqual([]);
  // The scanner works again.
  await db`update upload_files set data = ${pdf("slow.pdf", "now readable").buffer} where upload_id = ${id}`;
  await admin.getByRole("button", { name: "Scan again" }).click();
  await expect(admin.getByText("waiting for another scan")).toBeVisible();
  await expect.poll(async () => (await named("slow.pdf")).status).toBe("clean");
  expect(await open(admin, "slow.pdf")).toBe(200);
});

test("staff remove a blocked file and its record stays", async () => {
  await admin.goto("/admin/uploads?status=blocked");
  const row = admin.getByRole("row").filter({ hasText: "virus.pdf" });
  await expect(row).toContainText("Eicar-Test-Signature");
  await expect(row.getByRole("button", { name: "Scan again" })).toHaveCount(0);
  await row.getByRole("button", { name: "Remove", exact: true }).click();
  await admin.getByRole("button", { name: "Remove file" }).click();
  await expect(admin.getByText("The file was removed.")).toBeVisible();
  expect(await db`select 1 from upload_files where upload_id = ${(await named("virus.pdf")).id}`).toHaveLength(0);
  expect(await db`select 1 from audit_log where school_id = ${a.id} and action = 'upload.removed'`).toHaveLength(1);
  expect(await db`select title from notifications where user_id = ${a.admin.id} and title = 'Upload blocked'`).toHaveLength(1);
});

test("a spreadsheet is read only after the scan, and once", async () => {
  const csv = (text: string) => ({ name: "class.csv", mimeType: "text/csv", buffer: Buffer.from(`GR No,Student Name,Class\nS-1,Scan One ${text},5A\n`) });
  const send = async (text: string) => { await admin.goto("/move-from-excel"); await admin.setInputFiles("#file", csv(text)); await admin.getByRole("button", { name: "Upload and check" }).click(); };
  await send(EICAR.replaceAll(",", ""));
  await expect(admin.getByText("The malware scan blocked this file")).toBeVisible();
  await send("SIMULATE-SLOW");
  await expect(admin.getByText("waiting for the malware scan")).toBeVisible();
  expect(await db`select 1 from import_batches where school_id = ${a.id}`).toHaveLength(0);
  await expect(admin.getByRole("button", { name: "Continue" })).toHaveCount(0);
  await db`update upload_files set data = ${csv("").buffer} where upload_id in (select id from uploads where school_id = ${a.id} and kind = 'import' and status = 'pending')`;
  await due();
  await scan(admin);
  const twin = await admin.context().newPage();
  for (const p of [admin, twin]) await p.goto("/move-from-excel");
  await admin.getByRole("button", { name: "Continue" }).click();
  await admin.waitForURL(/move-from-excel\/\d+/);
  await twin.getByRole("button", { name: "Continue" }).click();
  await expect(twin.getByRole("button", { name: "Continue" })).toHaveCount(0);
  expect(await db`select file_name from import_batches where school_id = ${a.id}`).toHaveLength(1);
});

test("a queue that stands still shows up in monitoring", async ({ request }) => {
  const checks = async () => ((await (await request.get("/api/monitor", { headers: { authorization: `Bearer ${process.env.MONITOR_SECRET}` } })).json()) as { checks: { key: string; ok: boolean }[] }).checks.find((c) => c.key === "uploads-waiting")!.ok;
  const [u] = await db`insert into uploads (school_id, kind, file_name, size, sha256, created_at, next_try_at) values (${a.id}, 'support', 'old.pdf', 1, 'x', now() - interval '40 minutes', now() + interval '1 hour') returning id`;
  expect(await checks()).toBe(false);
  await db`delete from uploads where id = ${u.id}`;
});
