import { expect, test, type Browser, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import postgres from "postgres";
import { addDays } from "../src/lib/date-range";
import { signIn, trackErrors } from "./helpers";

/**
 * Promotion from publishing the final exam to starting the next year. Runs in a small school of its own, created for the
 * run, so every student stands for one case and nothing here moves the demo school's students. The tests follow one another.
 */
test.describe.configure({ mode: "serial" });
const db = postgres(process.env.DATABASE_URL!, { max: 2, types: { numeric: { to: 1700, from: [1700], serialize: String, parse: Number } } });
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
const run = Date.now().toString(36);
const ADMIN = `promo-admin-${run}@e2e.test`, TEACHER = `promo-teacher-${run}@e2e.test`, PUPIL = `promo-pupil-${run}@e2e.test`;
const nextStart = addDays(today, 31), nextEnd = addDays(today, 390);
let grade1: number;
let school: number, year1: number, year2: number, exam: number;
const section: Record<string, number> = {}, subject: Record<string, number> = {}, student: Record<string, number> = {};

type Case = { id: number; state: string; reason_code: string; reason: string; forced: boolean; flag: string | null; to_section_id: number | null; to_enrollment_id: number | null; decided_by: number | null; overridden_rule: string; decision_reason: string; percent: number | null; outcome: string };
const caseOf = async (name: string) => (await db<Case[]>`select * from promotion_cases where student_id = ${student[name]} and from_year_id = ${year1}`)[0];
const enrollments = (name: string) => db<{ academic_year_id: number; section_id: number; status: string; source: string; roll_no: number }[]>`
  select academic_year_id, section_id, status, source, roll_no from student_enrollments where student_id = ${student[name]} and status <> 'cancelled' order by academic_year_id`;
const events = async (name: string) => (await db<{ event: string }[]>`select event from promotion_events where student_id = ${student[name]} order by id`).map((e) => e.event);

async function addStudent(name: string, sec: string, roll: number, math: number | null, english: number | null) {
  const [s] = await db<{ id: number }[]>`insert into students (school_id, admission_no, full_name, gender, section_id, roll_no, joined_on) values (${school}, ${`P-${name}`}, ${`${name} Tester`}, 'male', ${section[sec]}, ${roll}, ${addDays(today, -150)}) returning id`;
  student[name] = s.id;
  await db`insert into exam_marks (exam_id, student_id, subject_id, marks, max_marks) values (${exam}, ${s.id}, ${subject.Mathematics}, ${math}, 100), (${exam}, ${s.id}, ${subject.English}, ${english}, 100)`;
}

test.beforeAll(async () => {
  [{ id: school }] = await db<{ id: number }[]>`insert into schools (name, slug, plan_id, setup_completed_at) select ${`Promotion Test ${run}`}, ${`promo-${run}`}, plan_id, now() from schools where id = 1 returning id`;
  await db`insert into subscriptions (school_id, plan_id, status, renews_on, amount) select ${school}, plan_id, 'active', ${addDays(today, 300)}, amount from subscriptions where school_id = 1 limit 1`;
  await db`insert into role_permissions (school_id, role, permission, allowed) select ${school}, role, permission, allowed from role_permissions where school_id = 1`;
  await db`insert into users (school_id, name, email, password_hash, role, onboarded_at, activated_at)
    select ${school}, v.name, v.email, u.password_hash, v.role::user_role, now(), now() from users u,
      (values ('Promo Admin', ${ADMIN}, 'school_admin'), ('Promo Teacher', ${TEACHER}, 'teacher'), ('Alpha Tester', ${PUPIL}, 'student')) as v(name, email, role) where u.email = 'admin@cedar.edu.pk'`;
  [{ id: year1 }] = await db<{ id: number }[]>`insert into academic_years (school_id, name, starts_on, ends_on, current_term, is_current) values (${school}, '2090–91', ${addDays(today, -330)}, ${addDays(today, 30)}, 'Term 1', true) returning id`;
  await db`insert into passing_policies (school_id, academic_year_id, percent) values (${school}, ${year1}, 40)`;
  for (const [grade, names, cap] of [[1, ["A", "B"], 30], [2, ["A"], 2], [3, ["A", "B"], 30]] as const) {
    const [c] = await db<{ id: number }[]>`insert into classes (school_id, name, grade_level) values (${school}, ${`Grade ${grade}`}, ${grade}) returning id`;
    if (grade === 1) grade1 = c.id;
    for (const n of names) [{ id: section[`${grade}${n}`] }] = await db<{ id: number }[]>`insert into sections (class_id, name, capacity) values (${c.id}, ${n}, ${cap}) returning id`;
  }
  for (const n of ["Mathematics", "English"]) {
    [{ id: subject[n] }] = await db<{ id: number }[]>`insert into subjects (school_id, name, code) values (${school}, ${n}, ${n.slice(0, 3).toUpperCase()}) returning id`;
    for (const s of Object.values(section)) await db`insert into section_subjects (section_id, subject_id) values (${s}, ${subject[n]})`;
  }
  [{ id: exam }] = await db<{ id: number }[]>`insert into exams (school_id, name, term, starts_on, ends_on, status, is_final) values (${school}, 'Final Examination', 'Final', ${addDays(today, -12)}, ${addDays(today, -4)}, 'marking', true) returning id`;
  await addStudent("Alpha", "1A", 1, 80, 70);
  await addStudent("Bravo", "1A", 2, 20, 30);
  await addStudent("Charlie", "1A", 3, 88, 82);
  await addStudent("Delta", "1A", 4, 30, 75);
  await addStudent("Echo", "1A", 5, 90, null);
  await addStudent("Foxtrot", "1A", 6, 90, 90);
  await addStudent("Golf", "1A", 7, 95, 20);
  await addStudent("Lima", "1B", 1, 60, 60);
  await addStudent("Mike", "1B", 2, 61, 61);
  await addStudent("Hotel", "2A", 1, 70, 70);
  await addStudent("India", "2A", 2, 70, 70);
  await addStudent("Juliet", "3A", 1, 90, 90);
  await addStudent("Kilo", "3A", 2, 10, 10);
  await db`update students set user_id = (select id from users where email = ${PUPIL}) where id = ${student.Alpha}`;
  await db`insert into student_transfers (school_id, student_id, kind, effective_on, reason) values (${school}, ${student.Foxtrot}, 'withdrawal', ${today}, 'Family moved to Multan')`;
  await db`update students set status = 'transferred', archived_at = now(), archive_reason = 'Family moved to Multan' where id = ${student.Foxtrot}`;
});
test.afterAll(async () => { await db.end(); });

const row = (page: Page, name: string) => page.getByRole("table", { name: "Promotion of each student" }).getByRole("row", { name: new RegExp(name) });
const list = (q = "") => `/admin/promotions?year=${year1}${q}`;
const check = async (page: Page) => { await page.goto(list()); await page.getByRole("button", { name: "Check promotions" }).click(); await page.waitForURL(/checked=1|failed=/); };
const open = async (page: Page, name: string) => page.goto(`/admin/promotions/${(await caseOf(name)).id}`);
/** Tick students in the list and run one of the bulk actions on them. */
async function bulk(page: Page, names: string[], action: string, fill?: () => Promise<unknown>) {
  await page.goto(list());
  for (const n of names) await page.getByRole("checkbox", { name: `Select ${n} Tester` }).check();
  await page.getByLabel(`With ${names.length} selected`).selectOption(action);
  await fill?.();
  await page.locator("form#promotion-cases button[type=submit]").click();
  await expect(page.getByRole("list", { name: "Result for each student" })).toBeVisible();
  return page.getByRole("list", { name: "Result for each student" });
}
async function second(browser: Browser, email = ADMIN) {
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const page = await ctx.newPage();
  await signIn(page, email);
  return page;
}

test("holding results, then publishing twice at once evaluates everyone and notifies once", async ({ page, browser }) => {
  const errors = trackErrors(page);
  await signIn(page, ADMIN);
  for (const [name, kind, reason] of [["Charlie", "withheld", "Library book not returned"], ["Delta", "supplementary", "Resit in Mathematics"]]) {
    await page.goto(`/admin/exams/holds?exam=${exam}`);
    await page.getByLabel("Admission number").fill(`P-${name}`);
    await page.locator("#kind").selectOption(kind);
    await page.getByLabel("Reason").fill(reason);
    await page.getByRole("button", { name: "Hold result" }).click();
    await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText(reason);
  }
  const other = await second(browser);
  for (const p of [page, other]) { await p.goto(`/admin/exams?exam=${exam}`); await p.getByLabel("Publish with missing marks").check(); }
  await Promise.all([page, other].map(async (p) => { await p.getByRole("button", { name: "Finalize & publish results" }).click(); await p.waitForURL(/published=1/); }));
  await expect(page.getByText("Promotion has been worked out from this result.")).toBeVisible();
  const [{ n }] = await db<{ n: number }[]>`select count(*)::int as n from notifications where title = 'Results published' and user_id = (select id from users where email = ${PUPIL})`;
  expect(n).toBe(1);

  // the next year isn't set up: those who passed are blocked, everyone else has their own reason
  const want: Record<string, [string, string]> = {
    Alpha: ["blocked", "no_next_year"], Bravo: ["failed", "below_pass"], Charlie: ["pending", "withheld"], Delta: ["pending", "supplementary"], Echo: ["pending", "missing_marks"],
    Foxtrot: ["excluded", "transferred"], Golf: ["review", "failed_subjects"], Juliet: ["final_class", "highest_class"], Kilo: ["failed", "below_pass"],
  };
  for (const [name, [state, code]] of Object.entries(want)) { const c = await caseOf(name); expect([name, c.state, c.reason_code]).toEqual([name, state, code]); }
  await page.goto(list());
  await expect(page.getByText("has not been set up, so students who pass are held as blocked")).toBeVisible();
  await expect(row(page, "Foxtrot")).toContainText("Family moved to Multan");
  await expect(row(page, "Charlie")).toContainText("Library book not returned");
  await expect(row(page, "Echo")).toContainText("Marks missing in English");
  await expect(row(page, "Golf")).toContainText("below 40% in English");
  expect(await events("Alpha")).toEqual(["evaluated"]); // the second publication recorded nothing new
  await other.context().close();
  expect(errors).toEqual([]);
});

test("a held result is hidden from the student", async ({ page }) => {
  await db`update students set user_id = null where id = ${student.Alpha}`;
  await db`update students set user_id = (select id from users where email = ${PUPIL}) where id = ${student.Charlie}`;
  await signIn(page, PUPIL);
  await page.goto("/student/results");
  await expect(page.locator("main")).not.toContainText("88");
  await page.goto(`/report-cards/${exam}/${student.Charlie}`);
  await expect(page.locator("main")).not.toContainText("88");
  await expect(page.locator("main")).toContainText(/withheld|held/i);
  await db`update students set user_id = null where id = ${student.Charlie}`;
  await db`update students set user_id = (select id from users where email = ${PUPIL}) where id = ${student.Alpha}`;
});

test("one class failing to process leaves the others done, and running again finishes it", async ({ page, browser }) => {
  await signIn(page, ADMIN);
  await page.goto("/admin/setup?step=year");
  await page.locator("#name").fill("2091–92");
  await page.getByLabel("Start date").fill(nextStart);
  await page.getByLabel("End date").fill(nextEnd);
  await page.getByRole("button", { name: "Save academic year" }).click();
  await page.waitForURL(/year=saved/);
  [{ id: year2 }] = await db<{ id: number }[]>`select id from academic_years where school_id = ${school} and not is_current`;
  // India already has a place somewhere else for next year
  await db`insert into student_enrollments (school_id, student_id, academic_year_id, section_id, status, source) values (${school}, ${student.India}, ${year2}, ${section["3B"]}, 'upcoming', 'placement')`;

  // the database refuses one student in 1A, as a crash half-way through that class would
  await db.unsafe(`create or replace function promo_test_break() returns trigger language plpgsql as $$ begin if new.student_id = ${student.Golf} then raise exception 'simulated failure'; end if; return new; end $$;
    create trigger promo_test_break before insert or update on promotion_cases for each row execute function promo_test_break()`);
  try {
    await check(page);
    await expect(page.getByText("Could not check Grade 1A")).toBeVisible();
    expect((await caseOf("Alpha")).state).toBe("blocked"); // nothing of 1A was half saved
    expect(await enrollments("Alpha")).toHaveLength(1);
    expect((await caseOf("Lima")).state).toBe("promoted");
    expect((await caseOf("Hotel")).state).toBe("promoted");
  } finally {
    await db.unsafe("drop trigger if exists promo_test_break on promotion_cases; drop function if exists promo_test_break()");
  }
  // three people press the button together
  const others = [await second(browser), await second(browser)];
  await Promise.all([page, ...others].map(check));
  for (const o of others) await o.context().close();

  // 2A has two places: Lima and Mike of 1B took them in the first run
  expect([(await caseOf("Lima")).state, (await caseOf("Mike")).state]).toEqual(["promoted", "promoted"]);
  expect(await caseOf("Alpha")).toMatchObject({ state: "blocked", reason_code: "section_full" });
  await page.goto(list("&q=Alpha"));
  await expect(row(page, "Alpha")).toContainText("Grade 2A is full (2 of 2 places taken)");
  expect(await caseOf("India")).toMatchObject({ state: "blocked", reason_code: "already_enrolled" });
  for (const n of ["Lima", "Mike", "Hotel"]) expect((await events(n)).filter((e) => e === "promoted")).toHaveLength(1);

  // make room and retry only Alpha
  await db`update sections set capacity = 10 where id = ${section["2A"]}`;
  await expect(await bulk(page, ["Alpha", "India"], "retry")).toContainText("Alpha Tester Promoted");
  const [now, next] = await enrollments("Alpha");
  expect(now).toMatchObject({ academic_year_id: year1, section_id: section["1A"], status: "active", roll_no: 1 });
  expect(next).toMatchObject({ academic_year_id: year2, section_id: section["2A"], status: "upcoming", source: "promotion", roll_no: 3 });
  const [live] = await db<{ section_id: number }[]>`select section_id from students where id = ${student.Alpha}`;
  expect(live.section_id).toBe(section["1A"]); // still in class this year
  // staff choose the place India already has
  await expect(await bulk(page, ["India"], "place", () => page.getByLabel("Promote into").selectOption(String(section["3B"])))).toContainText("Promoted to Grade 3B");
  expect((await enrollments("India"))).toHaveLength(2);
});

test("pending results are decided when they become official", async ({ page }) => {
  await signIn(page, ADMIN);
  const release = async (name: string) => {
    await page.goto(`/admin/exams/holds?exam=${exam}`);
    await page.getByRole("row", { name: new RegExp(name) }).getByRole("button", { name: "Release" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Release result" }).click();
    await page.waitForURL(/released=1/);
  };
  await release("Charlie");
  expect((await caseOf("Charlie")).state).toBe("promoted");
  // supplementary mark and a missing mark are entered on the normal mark sheet
  const enter = async (subj: string, name: string, mark: string) => {
    await page.goto(`/admin/exams/sheet?exam=${exam}&section=${section["1A"]}&subject=${subject[subj]}&class=${grade1}`);
    await page.locator(`input[name="m_${student[name]}"]`).fill(mark);
    await page.getByRole("button", { name: /Save/ }).first().click();
    await page.waitForURL(/saved=1/);
  };
  await enter("Mathematics", "Delta", "55");
  expect((await caseOf("Delta")).state).toBe("pending"); // still held
  await release("Delta");
  expect((await caseOf("Delta")).state).toBe("promoted");
  await enter("English", "Echo", "66");
  expect((await caseOf("Echo")).state).toBe("promoted");
  const [h] = await db`select old_marks, new_marks from exam_mark_history where student_id = ${student.Echo}`;
  expect(h).toMatchObject({ old_marks: null, new_marks: 66 });
});

test("force promotion needs an administrator, a destination and a reason, and is recorded", async ({ page, browser }) => {
  await signIn(page, ADMIN);
  const before = await db`select subject_id, marks from exam_marks where student_id = ${student.Bravo} order by 1`;
  await open(page, "Bravo");
  await page.locator("main #action").selectOption("force");
  await expect(page.getByText("Rule being overridden: Scored 25.0%, below the pass mark of 40%")).toBeVisible();
  await expect(page.getByText("Status now: Did not pass")).toBeVisible();
  const submit = page.locator("main form button[type=submit]", { hasText: "Force promotion" });
  // take off the browser's own checks to see that the server refuses too
  const bare = () => page.evaluate(() => document.querySelectorAll("main form").forEach((f) => { (f as HTMLFormElement).noValidate = true; }));
  await bare();
  await submit.click();
  await expect(page.getByText("Choose the class and section to promote into.")).toBeVisible();
  await page.locator("#to").selectOption(String(section["2A"]));
  await page.getByLabel("Reason (required)").fill("short");
  let sent: { url: string; headers: Record<string, string>; body: Buffer | null } | undefined;
  page.on("request", (r) => { if (r.method() === "POST" && r.headers()["next-action"]) sent = { url: r.url(), headers: r.headers(), body: r.postDataBuffer() }; });
  await submit.click();
  await expect(page.getByText("Give a reason of at least 10 characters")).toBeVisible();
  // the form only offers higher classes, so put this year's class in by hand
  await page.locator("#to").evaluate((el: HTMLSelectElement, id) => { el.add(new Option("1B", String(id))); }, section["1B"]);
  await page.locator("#to").selectOption(String(section["1B"]));
  await page.getByLabel("Reason (required)").fill("Approved by the principal after a parent meeting");
  await submit.click();
  await expect(page.getByText("Choose a class above Grade 1.")).toBeVisible();
  expect((await caseOf("Bravo")).state).toBe("failed");

  // a teacher can't open the page, and replaying the administrator's own request as a teacher does nothing
  const teacher = await second(browser, TEACHER);
  await teacher.goto(list());
  expect(new URL(teacher.url()).pathname).not.toBe("/admin/promotions");
  const skip = new Set(["cookie", "content-length", "host"]);
  const replay = async (p: Page, data: Buffer) => (await p.request.post(sent!.url, { headers: Object.fromEntries(Object.entries(sent!.headers).filter(([k]) => !skip.has(k) && !k.startsWith(":"))), data, maxRedirects: 0 })).text();
  expect(await replay(page, sent!.body!)).toContain("Choose a class above Grade 1."); // the copy does reach the action
  const body = Buffer.from(sent!.body!.toString("latin1").replace(new RegExp(`\\b${section["1B"]}\\b`), String(section["2A"])), "latin1");
  expect(await replay(teacher, body)).not.toContain("Bravo");
  expect((await caseOf("Bravo")).state).toBe("failed");
  await teacher.context().close();
  // an administrator of another school can't see the case
  const outsider = await second(browser, "admin@beacon.edu.pk");
  await outsider.goto(`/admin/promotions/${(await caseOf("Bravo")).id}`);
  await expect(outsider.locator("body")).not.toContainText("Bravo Tester");
  await outsider.context().close();

  await page.locator("#to").selectOption(String(section["2A"]));
  await submit.click();
  await expect(page.getByText("Reason given")).toBeVisible();
  await expect(page.locator("main")).toContainText("Approved byPromo Admin");
  const c = await caseOf("Bravo");
  expect(c).toMatchObject({ state: "promoted", forced: true, outcome: "fail", percent: 25, to_section_id: section["2A"], decision_reason: "Approved by the principal after a parent meeting" });
  expect(c.overridden_rule).toContain("below the pass mark");
  expect(c.decided_by).not.toBeNull();
  expect(await db`select subject_id, marks from exam_marks where student_id = ${student.Bravo} order by 1`).toEqual(before);
  await expect(page.locator("main")).toContainText("Force promoted");
  await expect(db`update promotion_events set reason = 'x' where student_id = ${student.Bravo}`).rejects.toThrow(/append-only/);
  await expect(db`insert into student_enrollments (school_id, student_id, academic_year_id, section_id) values (${school}, ${student.Bravo}, ${year2}, ${section["2A"]})`).rejects.toThrow(/unique/);
});

test("a class processed in bulk reports each student and leaves the rest to retry", async ({ page }) => {
  await signIn(page, ADMIN);
  const out = await bulk(page, ["Golf", "Juliet", "Alpha"], "repeat");
  await expect(out).toContainText("Golf Tester Will repeat in Grade 1A");
  await expect(out).toContainText("Juliet Tester Only a student who did not pass");
  await expect(out).toContainText("Alpha Tester Already promoted.");
  await expect(page.getByText("1 of 3 done")).toBeVisible();
  expect(await enrollments("Golf")).toMatchObject([{ academic_year_id: year1, section_id: section["1A"] }, { academic_year_id: year2, section_id: section["1A"], source: "repeat", status: "upcoming" }]);
  await expect(await bulk(page, ["Juliet"], "complete")).toContainText("Completed school.");
  const [j] = await db`select status from students where id = ${student.Juliet}`;
  expect(j.status).toBe("graduated");
  expect(await enrollments("Juliet")).toMatchObject([{ academic_year_id: year1, status: "graduated" }]);
});

test("a corrected or withdrawn result flags the promotion and moves nobody", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto(`/admin/exams/sheet?exam=${exam}&section=${section["1A"]}&subject=${subject.Mathematics}&class=${grade1}`);
  await page.locator(`input[name="m_${student.Alpha}"]`).fill("5");
  await page.getByRole("button", { name: /Save/ }).first().click();
  await page.waitForURL(/saved=1/);
  expect(await caseOf("Alpha")).toMatchObject({ state: "promoted", flag: "result_changed", outcome: "fail" });
  expect((await enrollments("Alpha"))[1]).toMatchObject({ section_id: section["2A"], status: "upcoming" });
  await page.goto(list("&view=flagged"));
  await expect(row(page, "Alpha")).toContainText("the corrected result no longer supports it");

  await page.goto(`/admin/exams?exam=${exam}`);
  await page.getByRole("button", { name: "Withdraw results" }).click();
  await expect(page.getByRole("button", { name: "Finalize & publish results" })).toBeVisible();
  expect(await caseOf("Hotel")).toMatchObject({ state: "promoted", flag: "withdrawn" });
  await page.getByRole("button", { name: "Finalize & publish results" }).click();
  await page.waitForURL(/published=1/);
  expect(await caseOf("Hotel")).toMatchObject({ state: "promoted", flag: null });
  expect(await caseOf("Alpha")).toMatchObject({ state: "promoted", flag: "result_changed" });
  expect(await enrollments("Hotel")).toHaveLength(2);
});

test("starting the year moves students, and a correction keeps what the new class recorded", async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, ADMIN);
  await page.goto(list());
  await page.getByRole("button", { name: "Start the year now" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Start the year" }).click();
  await page.waitForURL(/started=/);
  await expect(page.getByText(/The new year has started\. 10 students moved .* and 1 without a decision stay/)).toBeVisible();
  const live = async (n: string) => (await db`select section_id from students where id = ${student[n]}`)[0].section_id;
  expect(await live("Alpha")).toBe(section["2A"]);
  expect(await enrollments("Alpha")).toMatchObject([{ status: "completed", section_id: section["1A"] }, { status: "active", section_id: section["2A"] }]);
  expect(await enrollments("Kilo")).toMatchObject([{ status: "completed" }, { status: "active", source: "carried_over", section_id: section["3A"] }]);
  // last year's mark sheet still lists last year's class
  await page.goto(`/admin/exams/sheet?exam=${exam}&section=${section["1A"]}&subject=${subject.English}&class=${grade1}`);
  await expect(page.locator(`input[name="m_${student.Alpha}"]`)).toHaveValue("70");

  // attendance, a part-paid invoice and a test mark in the new class
  await db`insert into attendance (school_id, student_id, on_date, status) values (${school}, ${student.Alpha}, ${today}, 'present')`;
  await db`insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount, paid, status) values (${school}, ${student.Alpha}, ${`PRM-${run}`}, 'New year', ${today}, ${addDays(today, 10)}, 5000, 2000, 'partial')`;
  const [test1] = await db<{ id: number }[]>`insert into exams (school_id, name, term, starts_on, ends_on, academic_year_id) values (${school}, 'First test', 'Term 1', ${nextStart}, ${nextStart}, ${year2}) returning id`;
  await db`insert into exam_marks (exam_id, student_id, subject_id, marks) values (${test1.id}, ${student.Alpha}, ${subject.English}, 44)`;

  await open(page, "Alpha");
  await page.getByLabel("What should happen").selectOption("move");
  await page.getByLabel("Class", { exact: true }).selectOption("Grade 1");
  await page.locator("#to").selectOption(String(section["1A"]));
  await expect(page.locator("main")).toContainText("1 attendance days, 1 invoices (PKR 5,000 billed, PKR 2,000 paid), 1 exam marks");
  await page.getByLabel("Reason (required)").fill("Recheck lowered the Mathematics mark");
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByText("Records already exist in the current class.")).toBeVisible();
  expect(await live("Alpha")).toBe(section["2A"]);
  await page.getByLabel("I have read this.").check();
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByText("Will repeat in Grade 1A")).toBeVisible();
  expect(await live("Alpha")).toBe(section["1A"]);
  expect(await caseOf("Alpha")).toMatchObject({ state: "repeating", flag: null });
  const [left] = await db`select (select count(*) from attendance where student_id = ${student.Alpha})::int as a, (select sum(paid) from invoices where student_id = ${student.Alpha}) as p, (select count(*) from exam_marks where student_id = ${student.Alpha})::int as m`;
  expect(left).toMatchObject({ a: 1, p: 2000, m: 3 });
  expect(await enrollments("Alpha")).toMatchObject([{ status: "completed", section_id: section["1A"], roll_no: 1 }, { status: "active", section_id: section["1A"], source: "correction" }]);
  expect(await events("Alpha")).toContain("corrected");
  await page.reload();
  await expect(page.locator("main")).toContainText("Grade 2A to Grade 1A");

  // someone who was still undecided when the year started
  await expect(await bulk(page, ["Kilo"], "repeat")).toContainText("Will repeat in Grade 3A");
  expect((await enrollments("Kilo"))[1]).toMatchObject({ status: "active", source: "repeat" });
  await page.goto(`/admin/students/${student.Alpha}`);
  await expect(page.getByText("Classes by year")).toBeVisible();

  // the filled-in screens are accessible and fit a phone
  for (const path of [list(), `/admin/promotions/${(await caseOf("Alpha")).id}`, `/admin/promotions/${(await caseOf("Bravo")).id}`, `/admin/exams/holds?exam=${exam}`]) {
    await page.goto(path);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${path} ${v.id}: ${v.nodes[0].target}`)).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1280, height: 720 });
  }
  expect(errors).toEqual([]);
});
