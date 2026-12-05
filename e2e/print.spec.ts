/** Bulk printing: every print opens for the right roles, has one sheet per student/section, and prints one PDF page per sheet. */
import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import postgres from "postgres";
import { signIn, trackErrors } from "./helpers";

const db = () => postgres(process.env.DATABASE_URL ?? "postgres://schoolpay:schoolpay@localhost/schoolpay", { onnotice: () => {}, max: 1 });

async function pdfPages(page: Page) {
  await page.waitForLoadState("networkidle");
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  const doc = await PDFDocument.load(pdf);
  const { width, height } = doc.getPage(0).getSize();
  return { pages: doc.getPageCount(), landscape: width > height };
}

test("admin bulk prints vouchers, report cards, result sheet, register, class list and date sheet", async ({ page }) => {
  test.setTimeout(120_000);
  const sql = db();
  const [{ section, students }] = await sql<{ section: number; students: number }[]>`
    select s.section_id as section, count(*)::int as students from students s where s.school_id = 1 and s.status = 'active' group by 1 order by 2 desc, 1 limit 1`;
  const [{ period }] = await sql<{ period: string }[]>`select period from invoices where school_id = 1 group by period order by max(due_on) desc limit 1`;
  const [{ vouchers }] = await sql<{ vouchers: number }[]>`
    select count(*)::int as vouchers from invoices i join students s on s.id = i.student_id where i.period = ${period} and s.section_id = ${section} and i.status <> 'void'`;
  const [{ exam }] = await sql<{ exam: number }[]>`select id as exam from exams where school_id = 1 and status = 'published' order by id limit 1`;
  const [{ dsExam, classes }] = await sql<{ dsExam: number; classes: number }[]>`select exam_id as "dsExam", count(distinct class_id)::int as classes from exam_schedule group by exam_id order by 2 desc limit 1`;
  await sql.end();

  const errors = trackErrors(page);
  await signIn(page, "admin@cedar.edu.pk");
  await page.goto("/print");
  await expect(page.getByRole("heading", { name: "Bulk printing" })).toBeVisible();
  // The hub's form leads to the voucher print for the chosen month and class.
  await page.selectOption("#period", period);
  await page.selectOption("#v_section", String(section));
  await page.selectOption("#open", "0");
  await Promise.all([page.waitForURL(/\/print\/vouchers\?/), page.locator("form", { has: page.locator("#period") }).getByRole("button", { name: "Open print preview" }).click()]);
  await expect(page.locator("section.sheet")).toHaveCount(vouchers);
  await expect(page.locator("section.sheet").first()).toContainText("Bank copy");
  await expect(page.locator("section.sheet").first()).toContainText("Parent copy");
  expect(await pdfPages(page)).toEqual({ pages: vouchers, landscape: true });

  await page.goto(`/print/report-cards?exam=${exam}&section=${section}`);
  await expect(page.locator("section.sheet")).toHaveCount(students);
  expect(await pdfPages(page)).toEqual({ pages: students, landscape: false });

  await page.goto(`/print/results?exam=${exam}&section=${section}`);
  await expect(page.locator("section.sheet tbody tr")).toHaveCount(students + 1);
  expect(await pdfPages(page)).toEqual({ pages: 1, landscape: true });

  await page.goto(`/print/attendance?section=${section}&month=2026-11`);
  expect(await pdfPages(page)).toEqual({ pages: 1, landscape: true });

  await page.goto(`/print/class-list?section=${section}&blanks=4&title=Books%20received`);
  await expect(page.locator("section.sheet")).toContainText("Books received");
  await expect(page.locator("section.sheet tbody tr")).toHaveCount(students);
  expect((await pdfPages(page)).pages).toBe(1);

  await page.goto(`/print/date-sheet?exam=${dsExam}&class=all`);
  await expect(page.locator("section.sheet")).toHaveCount(classes);
  expect((await pdfPages(page)).pages).toBe(classes);
  expect(errors).toEqual([]);
});

test("whole-school vouchers print in batches", async ({ page }) => {
  await signIn(page, "accounts@cedar.edu.pk");
  await page.goto("/print");
  await expect(page.locator("#rc_exam")).toHaveCount(0); // accountants only get fee printing
  await page.locator("form", { has: page.locator("#period") }).getByRole("button", { name: "Open print preview" }).click();
  await page.waitForURL(/\/print\/vouchers\?/);
  const batches = page.getByRole("navigation", { name: "Print batches" }).getByRole("link");
  if (await batches.count()) {
    await expect(page.locator("section.sheet")).toHaveCount(150);
    await batches.last().click();
    await page.waitForURL(/page=\d+/);
  }
  expect(await page.locator("section.sheet").count()).toBeGreaterThan(0);
});

test("teachers print only their own sections and published report cards; no fee vouchers", async ({ page }) => {
  const sql = db();
  const [{ other }] = await sql<{ other: number }[]>`
    select se.id as other from sections se join classes c on c.id = se.class_id where c.school_id = 1 and se.class_teacher_id is distinct from 1
      and not exists (select 1 from section_subjects ss where ss.section_id = se.id and ss.teacher_id = 1) order by se.id limit 1`;
  const [{ draft }] = await sql<{ draft: number }[]>`select id as draft from exams where school_id = 1 and status <> 'published' order by id limit 1`;
  await sql.end();
  await signIn(page, "teacher@cedar.edu.pk");
  await page.goto("/print");
  await expect(page.locator("#period")).toHaveCount(0);
  await expect(page.locator("#cl_section option", { hasText: "Grade 6 A" })).toHaveCount(1);
  for (const u of [`/print/class-list?section=${other}`, `/print/report-cards?exam=${draft}&section=16`]) {
    await page.goto(u);
    await expect(page.getByText("We couldn’t find that page")).toBeVisible();
    await expect(page.locator("section.sheet")).toHaveCount(0);
  }
  await page.goto("/print/vouchers?period=December%202026");
  await page.waitForURL(/\/forbidden/);
  await page.goto("/print/class-list?section=16");
  await expect(page.locator("section.sheet")).toHaveCount(1);
});
