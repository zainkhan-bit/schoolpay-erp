/**
 * Creates (or repairs) the synthetic school the outside monitor signs in to. It holds one invented student and no real person.
 *   DATABASE_URL=… MONITOR_PASSWORD=… npm run monitor:setup
 * Running it again resets the password and puts back what is missing.
 */
import bcrypt from "bcryptjs";
import postgres from "postgres";

const url = process.env.DATABASE_URL, password = process.env.MONITOR_PASSWORD ?? "";
if (!url) throw new Error("Set DATABASE_URL to the owner's connection");
if (password.length < 20) throw new Error("Set MONITOR_PASSWORD to a random password of at least 20 characters, for example from: openssl rand -base64 24");
const sql = postgres(url, { max: 1, onnotice: () => {}, connection: process.env.DB_SCHEMA ? { search_path: `${process.env.DB_SCHEMA},public,extensions` } : {}, ssl: /supabase\.(co|com)/.test(url) ? "require" : undefined, prepare: !url.includes(":6543") });
const DOMAIN = "monitor.schoolpay.invalid", SLUG = "schoolpay-monitoring";

async function main() {
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('monitor-setup'))`;
    const one = async (find: postgres.PendingQuery<{ id: number }[]>, add: () => postgres.PendingQuery<{ id: number }[]>) => ((await find)[0] ?? (await add())[0]).id;
    // The largest plan without an invoice, so its subscription never lapses.
    const school = await one(tx`select id from schools where slug = ${SLUG}`, () => tx`insert into schools (name, slug, plan_id, setup_completed_at) select 'SchoolPay monitoring (not a real school)', ${SLUG}, max(id), now() from subscription_plans returning id`);
    if (!(await tx`select 1 from subscriptions where school_id = ${school}`).length) await tx`insert into subscriptions (school_id, plan_id, status, renews_on, amount) select ${school}, plan_id, 'active', '2099-12-31', 0 from schools where id = ${school}`;
    const hash = await bcrypt.hash(password, 12), person = async (who: "parent" | "accountant", name: string) => {
      const email = `${who}@${DOMAIN}`;
      const id = await one(tx`select id from users where email = ${email}`, () => tx`insert into users (school_id, name, email, password_hash, role, onboarded_at, activated_at) values (${school}, ${name}, ${email}, ${hash}, ${who}::user_role, now(), now()) returning id`);
      await tx`update users set password_hash = ${hash}, failed_logins = 0, status = 'active', locked_until = null where id = ${id}`;
      return id;
    };
    const parent = await person("parent", "Monitor Parent");
    await person("accountant", "Monitor Accountant");
    await one(tx`select id from academic_years where school_id = ${school}`, () => tx`insert into academic_years (school_id, name, starts_on, ends_on, current_term, is_current) values (${school}, 'Monitoring', '2026-01-01', '2099-12-31', 'Term 1', true) returning id`);
    const cls = await one(tx`select id from classes where school_id = ${school}`, () => tx`insert into classes (school_id, name, grade_level) values (${school}, 'Monitor Class', 1) returning id`);
    const section = await one(tx`select id from sections where class_id = ${cls}`, () => tx`insert into sections (class_id, name, capacity) values (${cls}, 'A', 5) returning id`);
    const subject = await one(tx`select id from subjects where school_id = ${school}`, () => tx`insert into subjects (school_id, name, code) values (${school}, 'Monitor Subject', 'MON') returning id`);
    const guardian = await one(tx`select id from guardians where school_id = ${school}`, () => tx`insert into guardians (school_id, user_id, name) values (${school}, ${parent}, 'Monitor Parent') returning id`);
    const student = await one(tx`select id from students where school_id = ${school}`, () => tx`insert into students (school_id, admission_no, full_name, gender, section_id, guardian_id, roll_no, joined_on) values (${school}, 'MON-1', 'Monitor Student', 'female', ${section}, ${guardian}, 1, '2026-01-01') returning id`);
    await one(tx`select id from invoices where school_id = ${school}`, () => tx`insert into invoices (school_id, student_id, invoice_no, period, issued_on, due_on, amount) values (${school}, ${student}, 'MONITOR-1', 'Monitoring', '2026-01-01', '2099-12-31', 1) returning id`);
    const exam = await one(tx`select id from exams where school_id = ${school}`, () => tx`insert into exams (school_id, name, term, starts_on, ends_on, status) values (${school}, 'Monitor Examination', 'Term 1', '2026-01-05', '2026-01-09', 'marking') returning id`);
    if (!(await tx`select 1 from exam_marks where exam_id = ${exam}`).length) await tx`insert into exam_marks (exam_id, student_id, subject_id, marks, max_marks) values (${exam}, ${student}, ${subject}, 90, 100)`;
    await tx`update exams set status = 'published' where id = ${exam} and status <> 'published'`;
  });
  await sql.end();
  console.log("The monitoring school is ready. Put the same MONITOR_PASSWORD into the monitor's secrets.");
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
