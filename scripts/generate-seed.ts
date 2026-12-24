/**
 * Generates db/seed.sql: deterministic demo data for School Pay ERP.
 *
 *   npx tsx scripts/generate-seed.ts
 *
 * Dates are written relative to `current_date`, so the demo always looks
 * "live" on the day the seed is applied. Every demo account uses the
 * password in DEMO_PASSWORD (hash precomputed below).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultRolePermissionRows, ROLE_PERMISSION_KEYS } from "../src/lib/role-defaults";

export const DEMO_PASSWORD = "SchoolPay#2026";
const HASH = "$2b$10$I2AivqVZsk7Hyc44mGPjQOSzWzJTd4DTgCHHeN5iI55ukH65WBkdm";

// ── deterministic PRNG ────────────────────────────────────────────────
let seed = 20261123;
function rand() {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
}
const pick = <T,>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];
const int = (min: number, max: number) => Math.floor(rand() * (max - min + 1)) + min;

const q = (v: unknown): string => {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (v instanceof Raw) return v.sql;
  if (Array.isArray(v)) return `array[${v.map(q).join(",")}]::text[]`;
  return `'${String(v).replace(/'/g, "''")}'`;
};
class Raw {
  constructor(public sql: string) {}
}
const raw = (s: string) => new Raw(s);
const daysAgo = (n: number) => raw(`(current_date - ${n})`);
const daysAhead = (n: number) => raw(`(current_date + ${n})`);
const tsAgo = (days: number, hour = 9, min = 0) =>
  raw(`((current_date - ${days} + time '${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}') at time zone 'Asia/Karachi')`);

const out: string[] = [];
function insert(table: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    out.push(
      `insert into ${table} (${cols.join(",")}) values\n` +
        chunk.map((r) => `(${cols.map((c) => (c in r ? q(r[c]) : "default")).join(",")})`).join(",\n") +
        ";",
    );
  }
}


/** Column-oriented insert via unnest(): far smaller than row-wise VALUES. */
function insertCols(table: string, cols: [string, string][], rows: unknown[][]) {
  const arrays = cols.map(([, type], ci) => `array[${rows.map((r) => q(r[ci])).join(",")}]::${type}[]`);
  out.push(`insert into ${table} (${cols.map(([c]) => c).join(",")})\nselect * from unnest(\n${arrays.join(",\n")});`);
}

// ── name pools ────────────────────────────────────────────────────────
const femaleFirst = ["Ayesha", "Areeba", "Fatima", "Zainab", "Hira", "Maham", "Iqra", "Sana", "Mahnoor", "Aleena", "Hania", "Anaya", "Eman", "Khadija", "Laiba", "Minahil", "Noor", "Rida", "Sara", "Zoya", "Amna", "Dua", "Mariam", "Inaya", "Hafsa"];
const maleFirst = ["Ali", "Ahmed", "Hamza", "Usman", "Bilal", "Hassan", "Hussain", "Abdullah", "Zain", "Saad", "Rayyan", "Taha", "Fahad", "Arham", "Ibrahim", "Musa", "Daniyal", "Shayan", "Haris", "Umar", "Talha", "Faris", "Ayaan", "Moiz", "Rehan", "Omar"];
const lastNames = ["Malik", "Khan", "Hassan", "Ahmed", "Raza", "Qureshi", "Sheikh", "Butt", "Chaudhry", "Siddiqui", "Abbasi", "Mirza", "Iqbal", "Javed", "Rauf", "Aslam", "Farooq", "Nawaz", "Hashmi", "Rehman", "Shah", "Baig", "Akhtar", "Anwar", "Zafar"];
const areas = ["Gulberg", "DHA Phase 5", "Model Town", "Johar Town", "Bahria Town", "Cantt", "Garden Town", "Faisal Town", "Wapda Town", "Township"];

// ── platform: plans and schools ───────────────────────────────────────
insert("subscription_plans", [
  { id: 1, name: "Starter", price_monthly: 15000, max_students: 300, max_campuses: 1, features: ["Admissions", "Fees", "Attendance", "Parent portal"] },
  { id: 2, name: "Growth", price_monthly: 45000, max_students: 1000, max_campuses: 2, features: ["Everything in Starter", "Exams & results", "Payroll", "Library", "Biometric sync"] },
  { id: 3, name: "Campus Pro", price_monthly: 85000, max_students: 2500, max_campuses: 5, features: ["Everything in Growth", "Transport GPS", "AI assistant", "Online payments", "Priority support"] },
  { id: 4, name: "Enterprise", price_monthly: 160000, max_students: 10000, max_campuses: 50, features: ["Everything in Campus Pro", "Custom domain", "SLA 99.9%", "Dedicated manager"] },
]);

const schoolDefs = [
  ["Cedar School", "cedar", "Lahore", "active", 3, "healthy"],
  ["Beacon Grammar School", "beacon", "Lahore", "active", 2, "healthy"],
  ["Crescent Public School", "crescent", "Karachi", "active", 3, "degraded"],
  ["Indus Valley Academy", "indus", "Hyderabad", "trial", 1, "healthy"],
  ["Margalla Model School", "margalla", "Islamabad", "active", 4, "healthy"],
  ["Ravi Foundation School", "ravi", "Lahore", "active", 2, "healthy"],
  ["Khyber Scholars", "khyber", "Peshawar", "trial", 2, "healthy"],
  ["Sapphire Montessori", "sapphire", "Karachi", "active", 1, "healthy"],
  ["Askari Learning Centre", "askari", "Rawalpindi", "suspended", 2, "failing"],
  ["Chenab Science College", "chenab", "Faisalabad", "active", 3, "healthy"],
  ["Quaid Heritage School", "quaid", "Multan", "trial", 1, "degraded"],
  ["Orchard Hill School", "orchard", "Sialkot", "active", 2, "healthy"],
] as const;
insert(
  "schools",
  schoolDefs.map(([name, slug, city, status, plan, sync], i) => ({
    id: i + 1,
    name,
    slug,
    city,
    address: `${pick(areas)}, ${city}`,
    phone: `+92 42 ${int(3500000, 3599999)}`,
    email: `office@${slug}.edu.pk`,
    status,
    plan_id: plan,
    sync_status: sync,
    created_at: tsAgo(int(40, 700)),
  })),
);
const planPrice = [0, 15000, 45000, 85000, 160000];
insert(
  "subscriptions",
  schoolDefs.map(([, , , status, plan], i) => ({
    school_id: i + 1,
    plan_id: plan,
    status: status === "trial" ? "trial" : status === "suspended" ? "past_due" : "active",
    started_on: daysAgo(int(60, 600)),
    renews_on: daysAhead(int(3, 60)),
    amount: planPrice[plan],
  })),
);
const pinv: Record<string, unknown>[] = [];
let pinvNo = 1;
schoolDefs.forEach(([, slug, , status, plan], i) => {
  if (status === "trial") return;
  for (let m = 3; m >= 0; m--) {
    const overdue = status === "suspended" && m <= 1;
    pinv.push({
      school_id: i + 1,
      invoice_no: `SP-INV-${String(pinvNo++).padStart(5, "0")}`,
      period: raw(`to_char(current_date - interval '${m} month', 'Mon YYYY')`),
      amount: planPrice[plan],
      status: overdue ? "overdue" : m === 0 ? "open" : "paid",
      issued_on: raw(`(date_trunc('month', current_date) - interval '${m} month')::date`),
      due_on: raw(`(date_trunc('month', current_date) - interval '${m} month' + interval '10 day')::date`),
      paid_on: overdue || m === 0 ? null : raw(`(date_trunc('month', current_date) - interval '${m} month' + interval '${int(2, 9)} day')::date`),
    });
    void slug;
  }
});
insert("platform_invoices", pinv);

insert("signup_requests", [
  { school_name: "Lahore Grammar Junior", contact_name: "Saima Tariq", email: "saima@lgj.edu.pk", phone: "+92 321 4455667", city: "Lahore", students_estimate: 640, plan_id: 2, status: "ready", documents_ok: true, domain_ok: true, payment_ok: true, notes: "Registration certificate and NTN verified.", created_at: tsAgo(1, 10, 15) },
  { school_name: "Bright Future Academy", contact_name: "Kamran Yousaf", email: "kamran@bfa.pk", phone: "+92 300 9988776", city: "Gujranwala", students_estimate: 420, plan_id: 1, status: "new", documents_ok: true, domain_ok: false, payment_ok: false, created_at: tsAgo(0, 8, 40) },
  { school_name: "Al-Noor Islamic School", contact_name: "Maulana Arif", email: "admin@alnoor.edu.pk", phone: "+92 333 1212121", city: "Multan", students_estimate: 900, plan_id: 3, status: "needs_info", documents_ok: false, domain_ok: true, payment_ok: false, notes: "Waiting on school registration certificate.", created_at: tsAgo(3, 14, 5) },
  { school_name: "Green Valley School", contact_name: "Nida Shah", email: "nida@greenvalley.pk", phone: "+92 345 7766554", city: "Abbottabad", students_estimate: 310, plan_id: 1, status: "new", documents_ok: false, domain_ok: false, payment_ok: false, created_at: tsAgo(0, 11, 20) },
  { school_name: "Pak-Turk Scholars", contact_name: "Emre Yilmaz", email: "emre@pts.edu.pk", phone: "+92 51 2223344", city: "Islamabad", students_estimate: 1500, plan_id: 4, status: "ready", documents_ok: true, domain_ok: true, payment_ok: true, created_at: tsAgo(2, 9, 0) },
  { school_name: "City Kids Montessori", contact_name: "Rabia Saleem", email: "rabia@citykids.pk", phone: "+92 302 5566778", city: "Karachi", students_estimate: 120, plan_id: 1, status: "rejected", notes: "Duplicate of an existing tenant.", created_at: tsAgo(6, 16, 0), decided_at: tsAgo(5, 10, 0) },
  { school_name: "Fazaia Model School", contact_name: "Wg Cdr Imran", email: "imran@fms.edu.pk", phone: "+92 51 9090909", city: "Rawalpindi", students_estimate: 1100, plan_id: 3, status: "approved", documents_ok: true, domain_ok: true, payment_ok: true, created_at: tsAgo(8, 12, 0), decided_at: tsAgo(7, 9, 30) },
  { school_name: "Sunrise Girls High", contact_name: "Shazia Parveen", email: "shazia@sunrise.pk", phone: "+92 311 3344556", city: "Bahawalpur", students_estimate: 560, plan_id: 2, status: "needs_info", documents_ok: true, domain_ok: false, payment_ok: false, notes: "Asked for preferred subdomain.", created_at: tsAgo(4, 13, 45) },
]);

// ── Cedar School (school 1) is the fully populated demo tenant ─────────
const S = 1;
insert("campuses", [
  { id: 1, school_id: S, name: "Main Campus", address: "12 Canal Road, Gulberg III, Lahore", is_main: true, code: "CDR-MAIN", phone: "+92 42 3571 0001" },
  { id: 2, school_id: S, name: "Junior Campus", address: "45 Main Boulevard, Johar Town, Lahore", is_main: false, code: "CDR-JR", phone: "+92 42 3571 0002" },
]);
insert("academic_years", [
  { school_id: S, name: "2025–26", starts_on: raw("(current_date - 460)"), ends_on: raw("(current_date - 100)"), current_term: "Term 3", is_current: false },
  { school_id: S, name: "2026–27", starts_on: raw("(current_date - 95)"), ends_on: raw("(current_date + 270)"), current_term: "Term 2", is_current: true },
]);

// users: fixed demo accounts first
type U = { id: number; school_id: number | null; name: string; email: string; phone: string; role: string; mfa_enabled?: boolean };
const users: U[] = [
  { id: 1, school_id: null, name: "Imran Siddiqui", email: "super@schoolpay.pk", phone: "+92 300 0000001", role: "super_admin", mfa_enabled: true },
  { id: 2, school_id: S, name: "Sameer Abdullah", email: "admin@cedar.edu.pk", phone: "+92 300 1112233", role: "school_admin" },
  { id: 3, school_id: S, name: "Nadia Khan", email: "registrar@cedar.edu.pk", phone: "+92 300 2223344", role: "school_admin" },
  { id: 4, school_id: S, name: "Farah Javed", email: "teacher@cedar.edu.pk", phone: "+92 301 3334455", role: "teacher" },
  { id: 5, school_id: S, name: "Kashif Mehmood", email: "accounts@cedar.edu.pk", phone: "+92 302 4445566", role: "accountant" },
  { id: 6, school_id: S, name: "Rabia Anwar", email: "hr@cedar.edu.pk", phone: "+92 303 5556677", role: "hr_officer" },
  { id: 7, school_id: S, name: "Tahir Hussain", email: "library@cedar.edu.pk", phone: "+92 304 6667788", role: "librarian" },
  { id: 8, school_id: S, name: "Waqas Ali", email: "transport@cedar.edu.pk", phone: "+92 305 7778899", role: "transport_manager" },
  { id: 9, school_id: S, name: "Omar Malik", email: "parent@cedar.edu.pk", phone: "+92 300 9876543", role: "parent" },
  { id: 10, school_id: S, name: "Ayesha Malik", email: "student@cedar.edu.pk", phone: "", role: "student" },
  { id: 11, school_id: 2, name: "Shahid Latif", email: "admin@beacon.edu.pk", phone: "+92 300 5550001", role: "school_admin" },
  { id: 12, school_id: S, name: "Hina Qureshi", email: "coordinator@cedar.edu.pk", phone: "+92 306 8889900", role: "coordinator" },
];
const nextUserId = 12;

// ── staff ─────────────────────────────────────────────────────────────
const subjectsDef = [
  ["English", "ENG", "medium"], ["Urdu", "URD", "medium"], ["Mathematics", "MTH", "heavy"], ["Science", "SCI", "heavy"],
  ["Islamiyat", "ISL", "light"], ["Social Studies", "SST", "light"], ["Computer Science", "CS", "medium"], ["Physics", "PHY", "heavy"],
  ["Chemistry", "CHE", "heavy"], ["Biology", "BIO", "heavy"], ["Art", "ART", "light"], ["Physical Education", "PE", "light"],
] as const;
insert("subjects", subjectsDef.map(([name, code, difficulty], i) => ({ id: i + 1, school_id: S, name, code, difficulty })));

type E = { id: number; name: string; designation: string; department: string; subject?: number; user_id?: number | null; basic: number };
const employees: E[] = [];
let eid = 1;
const teacherNames: string[] = ["Farah Javed"];
while (teacherNames.length < 64) {
  const female = rand() < 0.65;
  const n = `${pick(female ? femaleFirst : maleFirst)} ${pick(lastNames)}`;
  if (!teacherNames.includes(n)) teacherNames.push(n);
}
teacherNames.forEach((name, i) => {
  const subject = (i % subjectsDef.length) + 1;
  employees.push({
    id: eid++,
    name,
    designation: i < 4 ? "Senior Teacher" : i < 8 ? "Head of Department" : "Teacher",
    department: subjectsDef[subject - 1][0],
    subject,
    user_id: i === 0 ? 4 : null,
    basic: 65000 + int(0, 12) * 5000,
  });
});
const support: [string, string, string, number, number | null][] = [
  ["Sameer Abdullah", "Principal", "Administration", 280000, 2],
  ["Nadia Khan", "Registrar", "Administration", 140000, 3],
  ["Kashif Mehmood", "Accountant", "Finance", 120000, 5],
  ["Rabia Anwar", "HR Officer", "Human Resources", 115000, 6],
  ["Tahir Hussain", "Librarian", "Library", 85000, 7],
  ["Waqas Ali", "Transport Manager", "Transport", 95000, 8],
  ["Saba Rehman", "Vice Principal", "Administration", 210000, null],
  ["Junaid Akhtar", "Exam Coordinator", "Academics", 125000, null],
  ["Mehwish Baig", "Front Desk Officer", "Administration", 60000, null],
  ["Asif Nawaz", "IT Administrator", "IT", 110000, null],
  ["Ghulam Rasool", "Driver", "Transport", 45000, null],
  ["Muhammad Sharif", "Driver", "Transport", 45000, null],
  ["Abdul Ghaffar", "Driver", "Transport", 45000, null],
  ["Nasreen Bibi", "Attendant", "Transport", 35000, null],
  ["Shakeel Ahmed", "Security Supervisor", "Facilities", 55000, null],
  ["Rukhsana Perveen", "Nurse", "Health", 70000, null],
];
support.forEach(([name, designation, department, basic, user_id]) =>
  employees.push({ id: eid++, name, designation, department, basic, user_id }),
);
insert(
  "employees",
  employees.map((e) => ({
    id: e.id,
    school_id: S,
    user_id: e.user_id ?? null,
    employee_no: `EMP-${String(e.id).padStart(3, "0")}`,
    name: e.name,
    designation: e.designation,
    department: e.department,
    phone: `+92 3${int(0, 4)}${int(0, 9)} ${int(1000000, 9999999)}`,
    email: `${e.name.toLowerCase().replace(/[^a-z]+/g, ".")}@cedar.edu.pk`,
    cnic: `35202-${int(1000000, 9999999)}-${int(1, 9)}`,
    joined_on: daysAgo(int(120, 3000)),
    basic_salary: e.basic,
    allowances: Math.round(e.basic * 0.15),
    status: e.id === 27 ? "on_leave" : "active",
  })),
);
const teacherIds = employees.filter((e) => e.subject).map((e) => e.id);

// ── classes & sections: Grades 1–12 × A/B/C = 36 sections ────────────
const classRows = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, school_id: S, name: `Grade ${i + 1}`, grade_level: i + 1 }));
insert("classes", classRows);
const sectionRows: { id: number; class_id: number; name: string; room: string; capacity: number; class_teacher_id: number }[] = [];
let sid = 1;
for (const c of classRows)
  for (const name of ["A", "B", "C"])
    sectionRows.push({ id: sid++, class_id: c.id, name, room: `${c.grade_level <= 5 ? "J" : "S"}-${c.grade_level}${name}`, capacity: 36, class_teacher_id: teacherIds[(sid * 7) % teacherIds.length] });
// Farah Javed (employee 1) is class teacher of Grade 6A
const g6a = sectionRows.find((s) => s.class_id === 6 && s.name === "A")!;
g6a.class_teacher_id = 1;
insert("sections", sectionRows);
const subjectsForGrade = (g: number) =>
  g <= 5 ? [1, 2, 3, 4, 5, 6, 11, 12] : g <= 8 ? [1, 2, 3, 4, 5, 6, 7, 12] : [1, 2, 3, 7, 8, 9, 10, 5];
const sectionSubjects: { section_id: number; subject_id: number; teacher_id: number; periods_per_week: number }[] = [];
for (const s of sectionRows) {
  for (const subj of subjectsForGrade(s.class_id)) {
    const pool = employees.filter((e) => e.subject === subj).map((e) => e.id);
    let teacher = pool[(s.id + subj) % pool.length];
    if (s.id === g6a.id && subj === 1) teacher = 1; // Farah teaches 6A English
    if (subj === 1 && [g6a.id + 1, g6a.id + 3].includes(s.id)) teacher = 1; // and 6B, 7A English
    sectionSubjects.push({ section_id: s.id, subject_id: subj, teacher_id: teacher, periods_per_week: [3, 1].includes(subj) ? 6 : subj > 10 ? 2 : 4 });
  }
}
insert("section_subjects", sectionSubjects);

// timetable: Mon–Sat, 7 periods (Sat 4). Greedy, clash-free: a teacher is never in two rooms at once.
const periodTimes = [["08:00", "08:40"], ["08:40", "09:20"], ["09:20", "10:00"], ["10:20", "11:00"], ["11:00", "11:40"], ["11:40", "12:20"], ["12:30", "13:10"]];
const ttRows: unknown[][] = [];
{
  const left = new Map(sectionSubjects.map((x) => [`${x.section_id}:${x.subject_id}`, x.periods_per_week]));
  const usedToday = new Set<string>();
  for (let d = 1; d <= 6; d++) {
    for (let p = 1; p <= (d === 6 ? 4 : 7); p++) {
      const busy = new Set<number>();
      // rotate section order so no section always picks last
      const order = sectionRows.map((_, i) => sectionRows[(i + d * 5 + p * 3) % sectionRows.length]);
      for (const se of order) {
        const opts = sectionSubjects.filter((x) => x.section_id === se.id && !busy.has(x.teacher_id));
        if (!opts.length) { ttRows.push([se.id, d, p, periodTimes[p - 1][0], periodTimes[p - 1][1], null, null, se.room]); continue; }
        const score = (x: (typeof opts)[number]) =>
          (left.get(`${se.id}:${x.subject_id}`) ?? 0) * 10 - (usedToday.has(`${d}:${se.id}:${x.subject_id}`) ? 25 : 0) + ((x.subject_id + p + d + se.id) % 7) / 10;
        const pick = opts.reduce((a, b) => (score(b) > score(a) ? b : a));
        busy.add(pick.teacher_id);
        usedToday.add(`${d}:${se.id}:${pick.subject_id}`);
        left.set(`${se.id}:${pick.subject_id}`, (left.get(`${se.id}:${pick.subject_id}`) ?? 0) - 1);
        ttRows.push([se.id, d, p, periodTimes[p - 1][0], periodTimes[p - 1][1], pick.subject_id, pick.teacher_id, se.room]);
      }
    }
  }
}
insertCols("timetable_slots", [["section_id", "int"], ["day_of_week", "int"], ["period", "int"], ["starts_at", "time"], ["ends_at", "time"], ["subject_id", "int"], ["teacher_id", "int"], ["room", "text"]], ttRows);

insert("calendar_events", [
  { school_id: S, title: "Grade 8 mathematics assessment", owner: "Exam office", starts_at: tsAgo(0, 9, 30), kind: "exam" },
  { school_id: S, title: "Admissions panel", owner: "Registrar", starts_at: tsAgo(0, 11, 0), kind: "meeting" },
  { school_id: S, title: "Grade 8B science cover", owner: "Academic lead", starts_at: tsAgo(0, 12, 10), kind: "cover" },
  { school_id: S, title: "Staff cover review", owner: "Vice principal", starts_at: tsAgo(0, 13, 30), kind: "meeting" },
  { school_id: S, title: "Parent–teacher meeting · Grades 6–8", owner: "Principal", starts_at: raw("((current_date + 2 + time '10:00') at time zone 'Asia/Karachi')"), kind: "event" },
  { school_id: S, title: "Inter-house debate final", owner: "Co-curricular", starts_at: raw("((current_date + 5 + time '11:30') at time zone 'Asia/Karachi')"), kind: "event" },
  { school_id: S, title: "Winter break begins", owner: "Administration", starts_at: raw("((current_date + 18 + time '08:00') at time zone 'Asia/Karachi')"), kind: "holiday" },
]);

// ── guardians & students ──────────────────────────────────────────────
type G = { id: number; name: string; phone: string; email: string; relationship: string; user_id: number | null; last: string };
type St = { id: number; name: string; gender: string; section_id: number; guardian_id: number; admission_no: string; user_id: number | null; roll: number };
const guardians: G[] = [];
const students: St[] = [];
let gid = 1;
let stid = 1;

// Omar Malik (parent demo) has two children: Ayesha (6A) and Hamza (3B)
guardians.push({ id: gid++, name: "Omar Malik", phone: "+92 300 9876543", email: "parent@cedar.edu.pk", relationship: "Father", user_id: 9, last: "Malik" });

const totalStudents = 1248;
const perSection = sectionRows.map((_, i) => 34 + (i < totalStudents - 34 * 36 ? 1 : 0));
let admissionSeq = 1;
for (const s of sectionRows) {
  const count = perSection[s.id - 1];
  for (let r = 1; r <= count; r++) {
    let name: string, gender: string, guardianId: number, userId: number | null = null;
    if (s.id === g6a.id && r === 1) {
      name = "Ayesha Malik"; gender = "female"; guardianId = 1; userId = 10;
    } else if (s.class_id === 3 && s.name === "B" && r === 1) {
      name = "Hamza Malik"; gender = "male"; guardianId = 1;
    } else {
      gender = rand() < 0.5 ? "female" : "male";
      const last = pick(lastNames);
      name = `${pick(gender === "female" ? femaleFirst : maleFirst)} ${last}`;
      // ~15% share a guardian with an earlier sibling
      const sibling = guardians.length > 20 && rand() < 0.15 ? guardians.find((g) => g.last === last && g.id !== 1) : undefined;
      if (sibling) guardianId = sibling.id;
      else {
        const gname = `${pick(maleFirst)} ${last}`;
        guardians.push({ id: gid, name: gname, phone: `+92 3${int(0, 4)}${int(0, 9)} ${int(1000000, 9999999)}`, email: `${gname.toLowerCase().replace(/ /g, ".")}${gid}@example.com`, relationship: rand() < 0.85 ? "Father" : "Mother", user_id: null, last });
        guardianId = gid++;
      }
    }
    const adm = s.id === g6a.id && r === 1 ? "ADM-0241" : `ADM-${String(admissionSeq + 1000).padStart(4, "0")}`;
    admissionSeq++;
    students.push({ id: stid++, name, gender, section_id: s.id, guardian_id: guardianId, admission_no: adm, user_id: userId, roll: r });
  }
}
// Names are sent as indexes into the name pools to keep the seed small.
const nameIdx = (full: string, female: boolean) => {
  const [f, l] = full.split(" ");
  return [(female ? femaleFirst : maleFirst).indexOf(f) + 1, lastNames.indexOf(l) + 1];
};
const sqlArr = (a: readonly string[]) => `(array[${a.map(q).join(",")}])`;
insertCols("guardians", [["school_id", "int"], ["id", "int"], ["user_id", "int"], ["name", "text"], ["relationship", "text"]],
  guardians.map((g) => [S, g.id, g.user_id, g.id === 1 ? g.name : nameIdx(g.name, false).join(","), g.relationship === "Father" ? "F" : "M"]));
out.push(`update guardians set
  name = case when id = 1 then name else ${sqlArr(maleFirst)}[split_part(name, ',', 1)::int] || ' ' || ${sqlArr(lastNames)}[split_part(name, ',', 2)::int] end,
  relationship = case relationship when 'F' then 'Father' else 'Mother' end
  where school_id = ${S};
update guardians set
  phone = case when id = 1 then '+92 300 9876543' else '+92 3' || (abs(hashtext('p1' || id)) % 5) || (abs(hashtext('p2' || id)) % 10) || ' ' || (1000000 + abs(hashtext('p3' || id)) % 8999999) end,
  email = case when id = 1 then 'parent@cedar.edu.pk' else lower(replace(name, ' ', '.')) || id || '@example.com' end,
  cnic = '35202-' || (1000000 + abs(hashtext('cnic' || id)) % 8999999) || '-' || (1 + abs(hashtext('c' || id)) % 9),
  address = 'House ' || (1 + abs(hashtext('h' || id)) % 300) || ', ' || ${sqlArr(areas)}[1 + abs(hashtext('a' || id)) % ${areas.length}] || ', Lahore',
  occupation = (array['Business','Engineer','Doctor','Banker','Teacher','Government service','Shopkeeper'])[1 + abs(hashtext('o' || id)) % 7]
  where school_id = ${S};`);
insertCols("students", [["school_id", "int"], ["id", "int"], ["user_id", "int"], ["admission_no", "text"], ["full_name", "text"], ["section_id", "int"], ["guardian_id", "int"]],
  students.map((s) => [S, s.id, s.user_id, String(s.id), (s.gender === "female" ? "f" : "m") + nameIdx(s.name, s.gender === "female").join(","), s.section_id, s.guardian_id]));
out.push(`update students st set
  gender = case when left(full_name, 1) = 'f' then 'female' else 'male' end,
  full_name = (case when left(full_name, 1) = 'f' then ${sqlArr(femaleFirst)} else ${sqlArr(maleFirst)} end)[split_part(substr(full_name, 2), ',', 1)::int] || ' ' || ${sqlArr(lastNames)}[split_part(full_name, ',', 2)::int]
  where school_id = ${S};
update students st set
  admission_no = case when st.id = ${students.find((x) => x.admission_no === "ADM-0241")!.id} then 'ADM-0241' else 'ADM-' || (1000 + st.id) end,
  roll_no = (select count(*) from students s2 where s2.section_id = st.section_id and s2.id <= st.id),
  date_of_birth = current_date - ((5 + c.grade_level) * 365 + abs(hashtext('dob' || st.id)) % 360),
  blood_group = (array['A+','B+','O+','AB+','A-','O-','B-'])[1 + abs(hashtext('b' || st.id)) % 7],
  address = 'House ' || (1 + abs(hashtext('sh' || st.id)) % 300) || ', ' || ${sqlArr(areas)}[1 + abs(hashtext('sa' || st.id)) % ${areas.length}] || ', Lahore',
  joined_on = current_date - (abs(hashtext('j' || st.id)) % 2400),
  biometric_id = 'BIO-' || lpad(st.id::text, 5, '0')
  from sections se join classes c on c.id = se.class_id
  where se.id = st.section_id and st.school_id = ${S};`);
const ayesha = students.find((s) => s.admission_no === "ADM-0241")!;
const hamza = students.find((s) => s.guardian_id === 1 && s.admission_no !== "ADM-0241")!;

// ── attendance: last 30 school days via SQL (deterministic hash) ─────
out.push(`
insert into attendance (school_id, student_id, on_date, status, source, marked_by, marked_at)
select ${S}, s.id, d::date,
  case
    when s.id = ${ayesha.id} and (abs(hashtext(s.id::text || d::text)) % 100) < 3 then 'absent'
    when s.id <> ${ayesha.id} and (abs(hashtext(s.id::text || d::text)) % 1000) < 52 then 'absent'
    when (abs(hashtext(s.id::text || d::text)) % 1000) < 68 then 'late'
    when (abs(hashtext(s.id::text || d::text)) % 1000) < 75 then 'leave'
    else 'present' end,
  case when (abs(hashtext(d::text || s.id::text)) % 10) < 8 then 'biometric' else 'manual' end,
  4, d + time '08:05'
from students s
cross join generate_series(current_date - 42, current_date - 1, interval '1 day') d
where s.school_id = ${S} and extract(isodow from d) < 7;
`);
// today: biometric morning sync done for most sections (manual register still open for 6A)
out.push(`
insert into attendance (school_id, student_id, on_date, status, source, marked_by, marked_at)
select ${S}, s.id, current_date,
  case when (abs(hashtext(s.id::text || 'today')) % 1000) < 62 then 'absent'
       when (abs(hashtext(s.id::text || 'today')) % 1000) < 75 then 'late'
       else 'present' end,
  'biometric', null, current_date + time '08:10'
from students s
where s.school_id = ${S} and s.section_id <> ${g6a.id} and extract(isodow from current_date) < 7;
`);
// staff attendance (6 absent today)
out.push(`
insert into staff_attendance (school_id, employee_id, on_date, status, check_in, check_out, source)
select ${S}, e.id, d::date,
  case when (abs(hashtext(e.id::text || d::text)) % 100) < 3 then 'absent'
       when (abs(hashtext(e.id::text || d::text)) % 100) < 12 then 'late' else 'present' end,
  time '07:40' + (abs(hashtext(d::text || e.id::text)) % 40) * interval '1 minute',
  case when d::date < current_date then time '14:10' + (abs(hashtext(e.id::text)) % 50) * interval '1 minute' end,
  'biometric'
from employees e
cross join generate_series(current_date - 30, current_date, interval '1 day') d
where e.school_id = ${S} and extract(isodow from d) < 7;
`);

// ── biometric devices & sync exceptions ───────────────────────────────
insert("biometric_devices", [
  { school_id: S, name: "Main gate · Students", serial_no: "ZK-F22-0911", location: "Main Campus gate 1", status: "online", enrolled_count: 1104, last_sync_at: tsAgo(0, 8, 41) },
  { school_id: S, name: "Junior block entrance", serial_no: "ZK-F22-0912", location: "Junior Campus", status: "online", enrolled_count: 422, last_sync_at: tsAgo(0, 8, 38) },
  { school_id: S, name: "Staff room", serial_no: "ZK-K40-1203", location: "Admin block", status: "online", enrolled_count: 80, last_sync_at: tsAgo(0, 8, 42) },
  { school_id: S, name: "Senior block west", serial_no: "ZK-F22-0950", location: "Senior block", status: "offline", enrolled_count: 318, last_sync_at: tsAgo(1, 15, 12) },
]);
{
  // exceptions point at real people so resolving them can write attendance
  const pick = (i: number) => students[(i * 97) % students.length];
  const ex = [
    { device_id: 4, who: pick(3), on: daysAgo(0), issue: "Device offline · no punch received" },
    { device_id: 1, who: pick(5), on: daysAgo(0), issue: "Fingerprint not recognised (3 attempts)" },
    { device_id: 1, who: pick(8), on: daysAgo(1), issue: "Duplicate punch within 2 minutes", resolved: "Kept first punch" },
    { device_id: 2, who: pick(11), on: daysAgo(0), issue: "Unknown biometric ID BIO-99812 · missing student mapping" },
    { device_id: 2, who: pick(14), on: daysAgo(2), issue: "Unknown biometric ID BIO-99840 · missing student mapping" },
    { device_id: 4, who: pick(17), on: daysAgo(1), issue: "Device offline · no punch received" },
  ];
  insert("attendance_exceptions", [
    ...ex.map((e) => ({ school_id: S, device_id: e.device_id, person_name: e.who.name, person_kind: "student", student_id: e.who.id, on_date: e.on, issue: e.issue, status: e.resolved ? "resolved" : "open", resolution: e.resolved ?? "" })),
    { school_id: S, device_id: 3, person_name: employees[20].name, person_kind: "staff", employee_id: employees[20].id, on_date: daysAgo(0), issue: "Check-in without check-out yesterday", status: "open" },
  ]);
}

// ── admissions ────────────────────────────────────────────────────────
const appDefs = [
  { ref: "ADM-2026-084", student: "Areeba Hassan", gender: "female", dobDays: 3764, cls: 5, prev: "City Grammar School", gname: "Hassan Rauf", rel: "Father", phone: "+92 300 1234567", email: "hassan@example.com", score: 82, interview: true, notes: "Placement score 82%. Interview passed. Guardian requested transport information.", status: "under_review", checks: 4, days: 12, transport: true },
  { ref: "ADM-2026-085", student: "Rayan Qureshi", gender: "male", dobDays: 2650, cls: 2, prev: "Little Stars Montessori", gname: "Faisal Qureshi", rel: "Father", phone: "+92 321 5566778", email: "faisal.q@example.com", score: 74, interview: true, notes: "Strong reading level. Needs a seat in the Junior Campus.", status: "under_review", checks: 3, days: 10, transport: false },
  { ref: "ADM-2026-086", student: "Zoya Siddiqui", gender: "female", dobDays: 4480, cls: 7, prev: "Beaconhouse Johar Town", gname: "Sadia Siddiqui", rel: "Mother", phone: "+92 333 4455661", email: "sadia.s@example.com", score: null, interview: null, notes: "Transfer case mid-session.", status: "submitted", checks: 1, days: 2, transport: true },
  { ref: "ADM-2026-087", student: "Moiz Abbasi", gender: "male", dobDays: 5210, cls: 9, prev: "Govt. Boys High School", gname: "Tariq Abbasi", rel: "Father", phone: "+92 345 2233445", email: "tariq.a@example.com", score: 61, interview: false, notes: "Below placement threshold in mathematics.", status: "changes_requested", checks: 4, days: 18, transport: false, decision: "Please book a re-assessment for mathematics." },
  { ref: "ADM-2026-088", student: "Inaya Farooq", gender: "female", dobDays: 2290, cls: 1, prev: "—", gname: "Adeel Farooq", rel: "Father", phone: "+92 300 7788990", email: "adeel.f@example.com", score: 88, interview: true, notes: "Sibling already enrolled in Grade 4.", status: "submitted", checks: 2, days: 1, transport: false, online: true },
  { ref: "ADM-2026-083", student: "Taha Mirza", gender: "male", dobDays: 4020, cls: 6, prev: "The City School", gname: "Kamran Mirza", rel: "Father", phone: "+92 301 9988112", email: "kamran.m@example.com", score: 79, interview: true, notes: "Approved by principal.", status: "approved", checks: 4, days: 25, transport: false },
  { ref: "ADM-2026-089", student: "Hania Javed", gender: "female", dobDays: 3100, cls: 3, prev: "Allied School", gname: "Nadeem Javed", rel: "Father", phone: "+92 322 1100223", email: "nadeem.j@example.com", score: null, interview: null, notes: "Submitted through the online admission form.", status: "submitted", checks: 0, days: 0, transport: true, online: true },
];
const checkLabels: [string, string][] = [["Birth certificate", "Verified"], ["Previous report", "Verified"], ["Guardian CNIC", "Verified"], ["Duplicate check", "Clear"]];
appDefs.forEach((a, i) => {
  insert("applications", [{
    id: i + 1, school_id: S, ref_no: a.ref, student_name: a.student, gender: a.gender, date_of_birth: daysAgo(a.dobDays), applying_class_id: a.cls, applying_section: "A", previous_school: a.prev,
    guardian_name: a.gname, guardian_relationship: a.rel, guardian_phone: a.phone, guardian_email: a.email, guardian_cnic: `35202-${int(1000000, 9999999)}-${int(1, 9)}`,
    address: `House ${int(1, 300)}, ${pick(areas)}, Lahore`, needs_transport: a.transport, placement_score: a.score, interview_passed: a.interview, notes: a.notes,
    status: a.status, decision_note: (a as { decision?: string }).decision ?? "", reviewed_by: a.checks === 4 ? 3 : null, reviewed_at: a.checks === 4 ? tsAgo(Math.max(a.days - 1, 0), 9, 18) : null,
    source: (a as { online?: boolean }).online ? "online" : "office", submitted_at: tsAgo(a.days, 10, 30),
  }]);
  insert("application_checks", checkLabels.map(([label, result], k) => ({ application_id: i + 1, label, result: k < a.checks ? result : "Pending", done: k < a.checks, sort: k })));
});

// ── exams & marks ─────────────────────────────────────────────────────
insert("exams", [
  { id: 1, school_id: S, name: "First Term Examination", term: "Term 1", starts_on: daysAgo(60), ends_on: daysAgo(50), status: "published", published_at: tsAgo(40) },
  { id: 2, school_id: S, name: "Mid-Term Assessment", term: "Term 2", starts_on: daysAgo(12), ends_on: daysAgo(6), status: "marking" },
  { id: 3, school_id: S, name: "Final Examination", term: "Term 3", starts_on: daysAhead(120), ends_on: daysAhead(132), status: "scheduled", is_final: true },
]);
out.push(`
insert into exam_marks (exam_id, student_id, subject_id, marks, max_marks, entered_by)
select 1, s.id, ss.subject_id,
  least(100, greatest(28, 55 + (abs(hashtext(s.id::text || ss.subject_id::text || 'e1')) % 46) + case when s.id = ${ayesha.id} then 12 else 0 end)),
  100, 4
from students s join section_subjects ss on ss.section_id = s.section_id
where s.school_id = ${S};
insert into exam_marks (exam_id, student_id, subject_id, marks, max_marks, entered_by)
select 2, s.id, ss.subject_id,
  case
    when ss.teacher_id = 1 then null  -- Farah's English sections: still to be entered in the gradebook
    when abs(hashtext(ss.section_id::text || ss.subject_id::text || 'p')) % 25 = 0 and abs(hashtext(s.id::text || ss.subject_id::text)) % 12 < 2 then null  -- a few sheets with gaps
    else least(100, greatest(30, 52 + (abs(hashtext(s.id::text || ss.subject_id::text || 'e2m')) % 48) + case when s.id = ${ayesha.id} then 14 else 0 end))
  end,
  100, case when ss.teacher_id = 1 then null else 4 end
from students s join section_subjects ss on ss.section_id = s.section_id
where s.school_id = ${S};
-- three typing mistakes for the validation checker (marks above the maximum)
update exam_marks set marks = 110 where id in (
  select m.id from exam_marks m join students s on s.id = m.student_id join sections se on se.id = s.section_id
  where m.exam_id = 2 and se.class_id = 7 and m.subject_id = 3 and m.marks is not null order by m.id limit 3);
`);
// Mid-term English for Farah's sections not yet entered (teacher gradebook work)

// ── homework ──────────────────────────────────────────────────────────
const hwDefs = [
  { section: g6a.id, subject: 1, title: "Persuasive letter to the editor", instr: "Write a 250-word letter arguing for more green spaces in Lahore. Use three persuasive techniques.", due: 2, ago: 3, pts: 20 },
  { section: g6a.id, subject: 1, title: "Reading log · Chapter 5", instr: "Summarise chapter 5 of 'The Secret Garden' in 8–10 sentences.", due: -2, ago: 7, pts: 10 },
  { section: g6a.id, subject: 3, title: "Fractions worksheet 4B", instr: "Complete questions 1–20. Show working for word problems.", due: 1, ago: 2, pts: 20 },
  { section: g6a.id, subject: 4, title: "Plant cell diagram", instr: "Draw and label a plant cell. Add the function of each organelle.", due: 4, ago: 1, pts: 15 },
  { section: g6a.id + 1, subject: 1, title: "Poem analysis · 'Daffodils'", instr: "Identify imagery and rhyme scheme.", due: 3, ago: 2, pts: 10 },
  { section: g6a.id + 3, subject: 1, title: "Narrative opening paragraph", instr: "Write an opening paragraph that hooks the reader.", due: 5, ago: 1, pts: 10 },
  { section: g6a.id, subject: 6, title: "Map of Pakistan's provinces", instr: "Mark provincial capitals and major rivers.", due: -5, ago: 12, pts: 10 },
];
hwDefs.forEach((h, i) => {
  const teacher = sectionSubjects.find((x) => x.section_id === h.section && x.subject_id === h.subject)!.teacher_id;
  insert("homework", [{ id: i + 1, school_id: S, section_id: h.section, subject_id: h.subject, teacher_id: teacher, title: h.title, instructions: h.instr, due_on: raw(`(current_date + ${h.due})`), max_points: h.pts, created_at: tsAgo(h.ago, 14, 0) }]);
});
out.push(`
insert into homework_submissions (homework_id, student_id, content, status, points, feedback, submitted_at)
select h.id, s.id, 'Submitted work for ' || h.title,
  case when h.due_on < current_date then 'graded' else 'submitted' end,
  case when h.due_on < current_date then (h.max_points * (60 + abs(hashtext(s.id::text || h.id::text)) % 41) / 100) end,
  case when h.due_on < current_date then 'Good effort. See comments in the margin.' else '' end,
  h.created_at + interval '1 day'
from homework h join students s on s.section_id = h.section_id
where (abs(hashtext(s.id::text || h.id::text || 'sub')) % 100) < case when h.due_on < current_date then 92 else 55 end
  and not (s.id = ${ayesha.id} and h.id in (1, 3, 4));
`);

// ── fees ──────────────────────────────────────────────────────────────
const tuitionFor = (g: number) => (g <= 2 ? 2600 : g <= 5 ? 3000 : g <= 8 ? 3600 : g <= 10 ? 4200 : 4800);
const feeStructures: Record<string, unknown>[] = [];
for (const c of classRows) {
  feeStructures.push({ school_id: S, class_id: c.id, name: "Tuition fee", amount: tuitionFor(c.grade_level), frequency: "monthly" });
  feeStructures.push({ school_id: S, class_id: c.id, name: "Computer lab", amount: c.grade_level >= 6 ? 300 : 0, frequency: "monthly" });
  feeStructures.push({ school_id: S, class_id: c.id, name: "Examination fee", amount: 1500, frequency: "termly" });
  feeStructures.push({ school_id: S, class_id: c.id, name: "Annual charges", amount: 6000, frequency: "yearly" });
}
insert("fee_structures", feeStructures.filter((f) => (f.amount as number) > 0));

// sibling concessions: every child after the first per guardian gets 10%
out.push(`
insert into concessions (school_id, student_id, kind, percent, reason, status, approved_by)
select ${S}, id, 'sibling', 10, 'Second child sibling discount', 'approved', 2 from (
  select id, row_number() over (partition by guardian_id order by id) rn from students where school_id = ${S}) x
where rn > 1;`);

// invoices for the last 3 months (current month ≈76% collected), lines and payments
const tuitionCase = "case when c.grade_level <= 2 then 2600 when c.grade_level <= 5 then 3000 when c.grade_level <= 8 then 3600 when c.grade_level <= 10 then 4200 else 4800 end";
out.push(`
create temp table _inv as
select row_number() over (order by st.id, m.m desc) as id, st.id as student_id, m.m,
  ${tuitionCase} as tuition,
  case when c.grade_level >= 6 then 300 else 0 end as lab,
  case when exists (select 1 from concessions k where k.student_id = st.id) then round(${tuitionCase} * 0.1) else 0 end as discount,
  (abs(hashtext('inv' || st.id || '-' || m.m)) % 1000) / 1000.0 as h
from students st
join sections se on se.id = st.section_id
join classes c on c.id = se.class_id
cross join (values (2), (1), (0)) m(m)
where st.school_id = ${S};

alter table _inv add column amount numeric, add column paid numeric, add column status text;
update _inv set amount = tuition + lab + case when m = 1 then 1500 else 0 end;
update _inv set
  paid = case
    when student_id in (${ayesha.id}, ${hamza.id}) and m = 0 then 0
    when student_id = ${ayesha.id} then amount - discount
    when m = 2 then case when h < 0.97 then amount - discount else 0 end
    when m = 1 then case when h < 0.93 then amount - discount when h < 0.96 then round((amount - discount) / 2) else 0 end
    else case when h < 0.74 then amount - discount when h < 0.80 then round((amount - discount) / 2) else 0 end end;
update _inv set status = case
  when paid = amount - discount then 'paid'
  when paid > 0 then 'partial'
  when m > 0 then 'overdue' else 'unpaid' end;

insert into invoices (id, school_id, student_id, invoice_no, period, issued_on, due_on, amount, discount, fine, paid, status)
select id, ${S}, student_id, 'INV-' || lpad(id::text, 6, '0'),
  to_char(current_date - make_interval(months => m), 'FMMonth YYYY'),
  (date_trunc('month', current_date) - make_interval(months => m))::date,
  (date_trunc('month', current_date) - make_interval(months => m) + interval '9 day')::date,
  amount, discount, case when status = 'overdue' then 500 else 0 end, paid, status
from _inv;

insert into invoice_lines (invoice_id, description, amount)
select id, 'Tuition fee', tuition from _inv
union all select id, 'Computer lab', lab from _inv where lab > 0
union all select id, 'Examination fee', 1500 from _inv where m = 1;

insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method, reference, status, gateway, received_by, received_at, reconciled)
select ${S}, i.id, i.student_id, 'RCPT-' || lpad((row_number() over (order by i.id))::text, 6, '0'), i.paid,
  x.method,
  case x.method when 'online' then 'TXN' || (700000 + i.id) when 'bank' then 'HBL-' || (400000 + i.id) else '' end,
  'completed',
  case when x.method = 'online' then case when i.id % 2 = 0 then 'JazzCash' else 'Easypaisa' end end,
  5,
  least(now() - interval '5 minutes', case when i.m = 0 then current_date - (abs(hashtext('pd' || i.id)) % extract(day from current_date)::int)
    else greatest(date_trunc('month', current_date) - make_interval(months => i.m) + interval '1 day',
    current_date - greatest(i.m * 30 - (1 + abs(hashtext('pd' || i.id)) % 12), 0)) end
    + make_interval(hours => 8 + abs(hashtext('ph' || i.id)) % 7, mins => abs(hashtext('pm' || i.id)) % 60)),
  i.m > 0
from _inv i
cross join lateral (select (array['cash','bank','online','cash','bank','card'])[1 + abs(hashtext('pmeth' || i.id)) % 6] as method) x
where i.paid > 0;
drop table _inv;
`);
insert("payment_accounts", [
  { school_id: S, kind: "checkout", provider: "JazzCash", environment: "demo", merchant_id: "MC-CEDAR-221", state: "enabled", check_state: "ok", priority: 1 },
  { school_id: S, kind: "bank", provider: "Bank", environment: "manual", label: "Fee collection account", details: JSON.stringify({ bank: "HBL", title: "Cedar School", number: "0042-7788-0001", instructions: "Transfer the exact amount and write the invoice number in the note. We check transfers every working day before 3 PM." }), state: "enabled", check_state: "ok", priority: 2 },
  { school_id: S, kind: "wallet", provider: "Easypaisa", environment: "manual", label: "Accounts office wallet", details: JSON.stringify({ title: "Cedar School", number: "03451234567", instructions: "Send the exact amount from your Easypaisa app and keep the receipt." }), state: "enabled", check_state: "ok", priority: 3 },
  { school_id: S, kind: "checkout", provider: "Easypaisa", environment: "demo", merchant_id: "EP-77812", state: "enabled", check_state: "ok", priority: 4 },
  { school_id: 2, kind: "bank", provider: "Bank", environment: "manual", label: "", details: JSON.stringify({ bank: "Meezan Bank", title: "Beacon Grammar School", number: "0101-2034-5567", instructions: "Transfer the exact amount and quote the invoice number." }), state: "enabled", check_state: "ok", priority: 1 },
]);
insert("refunds", [
  { school_id: S, payment_id: 3, amount: 1500, reason: "Duplicate exam fee charged", status: "pending", requested_by: 5 },
  { school_id: S, payment_id: 40, amount: 3000, reason: "Student withdrew before month start", status: "approved", requested_by: 5, decided_by: 2 },
]);

// expenses & cash book
const expenseCats = [["Utilities", "LESCO"], ["Utilities", "SNGPL"], ["Maintenance", "Al-Madina Builders"], ["Stationery", "Paramount Books"], ["Transport fuel", "PSO Gulberg"], ["IT & software", "Nayatel"], ["Events", "Royal Caterers"], ["Cleaning", "CleanPro Services"], ["Sports", "Sports Corner"], ["Library", "Liberty Books"]] as const;
const expenses: Record<string, unknown>[] = [];
for (let i = 0; i < 46; i++) {
  const [cat, vendor] = pick(expenseCats);
  const ago = int(0, 75);
  expenses.push({ school_id: S, category: cat, vendor, description: `${cat} · ${vendor}`, amount: int(8, 180) * 1000, spent_on: daysAgo(ago), method: pick(["bank", "cash", "cheque"]), status: ago < 3 ? pick(["pending", "pending", "approved"]) : "paid", submitted_by: 5, approved_by: ago < 3 ? null : 2, created_at: tsAgo(ago, 12) });
}
insert("expenses", expenses);
out.push(`
insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by)
select school_id, received_at::date, 'Fee receipt ' || receipt_no, 'in', amount, case when method = 'cash' then 'cash' else 'bank' end, 'payment', id, received_by
from payments where school_id = ${S} and status = 'completed';
insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id, created_by)
select school_id, spent_on, category || ' · ' || vendor, 'out', amount, case when method = 'cash' then 'cash' else 'bank' end, 'expense', id, submitted_by
from expenses where school_id = ${S} and status = 'paid';
insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, created_by)
values (${S}, current_date - 80, 'Opening balance', 'in', 2500000, 'bank', 'manual', 5),
       (${S}, current_date - 80, 'Opening cash in hand', 'in', 150000, 'cash', 'manual', 5),
       (${S}, current_date - 3, 'Cash deposited to HBL', 'out', 400000, 'cash', 'transfer', 5),
       (${S}, current_date - 3, 'Cash deposit from office', 'in', 400000, 'bank', 'transfer', 5);
`);

// ── HR: leave & payroll ───────────────────────────────────────────────
insert("leave_requests", [
  { school_id: S, employee_id: 12, kind: "medical", from_date: daysAgo(2), to_date: daysAhead(3), reason: "Surgery recovery", status: "approved", decided_by: 6 },
  { school_id: S, employee_id: 27, kind: "maternity", from_date: daysAgo(20), to_date: daysAhead(70), reason: "Maternity leave", status: "approved", decided_by: 6 },
  { school_id: S, employee_id: 5, kind: "casual", from_date: daysAhead(1), to_date: daysAhead(1), reason: "Family wedding", status: "pending" },
  { school_id: S, employee_id: 33, kind: "casual", from_date: daysAhead(4), to_date: daysAhead(5), reason: "Personal work", status: "pending" },
  { school_id: S, employee_id: 41, kind: "earned", from_date: daysAhead(10), to_date: daysAhead(14), reason: "Travel to Skardu", status: "pending" },
  { school_id: S, employee_id: 18, kind: "casual", from_date: daysAgo(15), to_date: daysAgo(15), reason: "Bank work", status: "rejected", decided_by: 6 },
]);
const runs: Record<string, unknown>[] = [];
const slips: Record<string, unknown>[] = [];
[2, 1, 0].forEach((m, idx) => {
  const id = idx + 1;
  runs.push({ id, school_id: S, period: raw(`to_char(current_date - interval '${m} month', 'FMMonth YYYY')`), status: m === 0 ? "draft" : "paid", approved_by: m === 0 ? null : 2, paid_on: m === 0 ? null : raw(`(date_trunc('month', current_date) - interval '${m - 1} month')::date`) });
  for (const e of employees) {
    const allowances = Math.round(e.basic * 0.15);
    const deductions = Math.round(e.basic * 0.05) + (rand() < 0.08 ? 2500 : 0);
    slips.push({ run_id: id, employee_id: e.id, basic: e.basic, allowances, deductions, net: e.basic + allowances - deductions, status: m === 0 ? "pending" : "paid" });
  }
});
insert("payroll_runs", runs);
insert("payslips", slips);

// ── library ───────────────────────────────────────────────────────────
const bookDefs: [string, string, string][] = [
  ["The Secret Garden", "Frances Hodgson Burnett", "Fiction"], ["Charlotte's Web", "E. B. White", "Fiction"], ["Matilda", "Roald Dahl", "Fiction"],
  ["Wonder", "R. J. Palacio", "Fiction"], ["Harry Potter and the Philosopher's Stone", "J. K. Rowling", "Fiction"], ["The Little Prince", "Antoine de Saint-Exupéry", "Fiction"],
  ["A Brief History of Time", "Stephen Hawking", "Science"], ["The Diary of a Young Girl", "Anne Frank", "Biography"], ["I Am Malala", "Malala Yousafzai", "Biography"],
  ["Jinnah of Pakistan", "Stanley Wolpert", "History"], ["Oxford Primary Atlas", "Oxford", "Reference"], ["Oxford English Dictionary (School)", "Oxford", "Reference"],
  ["Bang-e-Dra", "Allama Muhammad Iqbal", "Urdu Literature"], ["Umrao Jaan Ada", "Mirza Hadi Ruswa", "Urdu Literature"], ["Raja Gidh", "Bano Qudsia", "Urdu Literature"],
  ["New Countdown Mathematics 6", "Oxford", "Textbook"], ["Science Matters 7", "Cambridge", "Textbook"], ["Computer Science for O Level", "Hodder", "Textbook"],
  ["The Hobbit", "J. R. R. Tolkien", "Fiction"], ["Holes", "Louis Sachar", "Fiction"], ["The Hungry Caterpillar", "Eric Carle", "Picture book"],
  ["National Geographic Kids Almanac", "National Geographic", "Reference"], ["Cosmos", "Carl Sagan", "Science"], ["Sapiens (Young Readers)", "Yuval Noah Harari", "History"],
  ["Ponniyin Selvan", "Kalki", "Fiction"], ["Mathematical Puzzles", "Martin Gardner", "Science"], ["The Alchemist", "Paulo Coelho", "Fiction"],
  ["Animal Farm", "George Orwell", "Fiction"], ["Treasure Island", "R. L. Stevenson", "Fiction"], ["Physics Matters", "Charles Chew", "Textbook"],
];
insert("books", bookDefs.map(([title, author, category], i) => {
  const copies = int(2, 8);
  return { id: i + 1, school_id: S, title, author, isbn: `978-${int(0, 9)}-${int(100, 999)}-${int(10000, 99999)}-${int(0, 9)}`, category, shelf: `${category.slice(0, 3).toUpperCase()}-${int(1, 20)}`, copies, available: copies };
}));
const loans: Record<string, unknown>[] = [];
for (let i = 0; i < 58; i++) {
  const book = int(1, bookDefs.length);
  const issuedAgo = int(1, 30);
  const returned = issuedAgo > 14 && rand() < 0.7;
  loans.push({ school_id: S, book_id: book, student_id: i === 0 ? ayesha.id : int(1, students.length), issued_on: daysAgo(issuedAgo), due_on: daysAgo(issuedAgo - 14), returned_on: returned ? daysAgo(issuedAgo - int(5, 14)) : null, fine: 0, issued_by: 7 });
}
insert("book_loans", loans);
out.push(`update books b set available = greatest(0, b.copies - (select count(*) from book_loans l where l.book_id = b.id and l.returned_on is null));`);

// ── transport ─────────────────────────────────────────────────────────
const routeDefs = [
  { code: "R-01", name: "Gulberg – DHA", fee: 4500, stops: [["Main Market Gulberg", 31.5106, 74.3436], ["Liberty Chowk", 31.5103, 74.3438], ["Kalma Chowk", 31.5046, 74.3315], ["DHA Phase 3", 31.4789, 74.3787], ["DHA Phase 5", 31.4637, 74.4086]] },
  { code: "R-02", name: "Johar Town – Model Town", fee: 4000, stops: [["Emporium Mall", 31.4676, 74.2662], ["Doctors Hospital", 31.4747, 74.2846], ["Model Town Link Rd", 31.4835, 74.3214], ["Model Town Park", 31.4834, 74.3256]] },
  { code: "R-03", name: "Bahria Town – Thokar", fee: 5500, stops: [["Bahria Town Gate", 31.3672, 74.1857], ["Thokar Niaz Baig", 31.4719, 74.2361], ["Canal View", 31.4890, 74.2672]] },
  { code: "R-04", name: "Cantt – Garden Town", fee: 4000, stops: [["Fortress Stadium", 31.5325, 74.3644], ["Mall Road", 31.5571, 74.3341], ["Garden Town", 31.5070, 74.3237], ["Barkat Market", 31.5094, 74.3221]] },
] as const;
const stopRows: Record<string, unknown>[] = [];
let stopId = 1;
const stopIdsByRoute: number[][] = [];
routeDefs.forEach((r, i) => {
  insert("routes", [{ id: i + 1, school_id: S, code: r.code, name: r.name, monthly_fee: r.fee }]);
  stopIdsByRoute[i] = [];
  r.stops.forEach(([name, lat, lng], k) => {
    stopIdsByRoute[i].push(stopId);
    stopRows.push({ id: stopId++, route_id: i + 1, name, sort: k + 1, pickup_time: `07:${String(5 + k * 8).padStart(2, "0")}`, lat, lng });
  });
});
insert("route_stops", stopRows);
insert("vehicles", [
  { id: 1, school_id: S, reg_no: "LEA-21-4471", model: "Toyota Coaster 2021", capacity: 29, route_id: 1, driver_name: "Ghulam Rasool", driver_phone: "+92 300 4411223", driver_license: "LHR-DL-778812", gps_device_id: "GPS-TK-1001", status: "active", fitness_due: daysAhead(120), last_lat: 31.4952, last_lng: 74.3601, last_speed: 34, last_ping_at: raw("now() - interval '40 seconds'"), insurance_due: daysAhead(200), license_expiry: daysAhead(400), emergency_contact: "+92 42 3577 0001" },
  { id: 2, school_id: S, reg_no: "LEB-19-8820", model: "Hino Poncho 2019", capacity: 35, route_id: 2, driver_name: "Muhammad Sharif", driver_phone: "+92 301 7788221", driver_license: "LHR-DL-662210", gps_device_id: "GPS-TK-1002", status: "active", fitness_due: daysAhead(45), last_lat: 31.4779, last_lng: 74.3001, last_speed: 0, last_ping_at: raw("now() - interval '2 minutes'"), insurance_due: daysAhead(90), license_expiry: daysAhead(60), emergency_contact: "+92 42 3577 0002" },
  { id: 3, school_id: S, reg_no: "LEC-22-1093", model: "Toyota Hiace 2022", capacity: 15, route_id: 3, driver_name: "Abdul Ghaffar", driver_phone: "+92 302 6655443", driver_license: "LHR-DL-901233", gps_device_id: "GPS-TK-1003", status: "active", fitness_due: daysAhead(10), last_lat: 31.4500, last_lng: 74.2300, last_speed: 41, last_ping_at: raw("now() - interval '14 minutes'"), insurance_due: daysAhead(25), license_expiry: daysAhead(500), emergency_contact: "+92 42 3577 0003" },
  { id: 4, school_id: S, reg_no: "LED-18-5560", model: "Isuzu Journey 2018", capacity: 30, route_id: 4, driver_name: "Rashid Mehmood", driver_phone: "+92 303 1122998", driver_license: "LHR-DL-441290", gps_device_id: "GPS-TK-1004", status: "maintenance", fitness_due: daysAgo(3), last_lat: 31.5204, last_lng: 74.3587, last_speed: 0, last_ping_at: raw("now() - interval '2 days'"), insurance_due: daysAhead(300), license_expiry: daysAhead(18), emergency_contact: "+92 42 3577 0004" },
]);
const ta: Record<string, unknown>[] = [];
const transportStudents = students.filter((s, i) => i % 13 === 0 || s.id === ayesha.id || s.id === hamza.id);
const seen = new Set<number>();
const seatsLeft = [25, 31, 13, 26]; // ~85% of each vehicle's capacity
let rr = 0;
transportStudents.forEach((s, i) => {
  if (seen.has(s.id)) return;
  let r = s.id === ayesha.id || s.id === hamza.id ? 0 : -1;
  for (let k = 0; r < 0 && k < 4; k++) { const c = (rr + k) % 4; if (seatsLeft[c] > 0) r = c; }
  if (r < 0) return;
  rr = (r + 1) % 4; seatsLeft[r]--; seen.add(s.id);
  const stops = stopIdsByRoute[r];
  ta.push({ student_id: s.id, route_id: r + 1, stop_id: s.id === ayesha.id || s.id === hamza.id ? stops[3] : stops[i % stops.length], starts_on: daysAgo(90) });
});
insert("transport_assignments", ta);
insert("trips", [
  { id: 1, school_id: S, vehicle_id: 1, route_id: 1, trip_date: daysAgo(0), direction: "pickup", status: "completed", started_at: tsAgo(0, 6, 50), ended_at: tsAgo(0, 7, 52) },
  { id: 2, school_id: S, vehicle_id: 2, route_id: 2, trip_date: daysAgo(0), direction: "pickup", status: "completed", started_at: tsAgo(0, 6, 55), ended_at: tsAgo(0, 7, 49) },
  { id: 3, school_id: S, vehicle_id: 3, route_id: 3, trip_date: daysAgo(0), direction: "pickup", status: "completed", started_at: tsAgo(0, 6, 40), ended_at: tsAgo(0, 7, 58) },
  { id: 4, school_id: S, vehicle_id: 1, route_id: 1, trip_date: daysAgo(0), direction: "drop", status: "in_progress", started_at: raw("now() - interval '18 minutes'") },
  { id: 5, school_id: S, vehicle_id: 2, route_id: 2, trip_date: daysAgo(0), direction: "drop", status: "scheduled" },
  { id: 6, school_id: S, vehicle_id: 3, route_id: 3, trip_date: daysAgo(0), direction: "drop", status: "scheduled" },
]);
out.push(`
insert into trip_boardings (trip_id, student_id, status, at)
select t.id, ta.student_id, case when (abs(hashtext(ta.student_id::text || t.id::text)) % 100) < 6 then 'absent' else 'boarded' end, t.started_at + interval '20 minutes'
from trips t join transport_assignments ta on ta.route_id = t.route_id
where t.status in ('completed','in_progress');
`);
insert("trip_incidents", [
  { school_id: S, trip_id: 3, vehicle_id: 3, severity: "medium", description: "Route diverted at Thokar due to road works; arrived 12 minutes late.", status: "open", reported_at: tsAgo(0, 7, 58) },
  { school_id: S, trip_id: null, vehicle_id: 4, severity: "high", description: "Brake inspection failed. Vehicle moved to maintenance; route R-04 served by R-01 overflow.", status: "open", reported_at: tsAgo(2, 15, 10) },
  { school_id: S, trip_id: 1, vehicle_id: 1, severity: "low", description: "Student boarded at wrong stop (Kalma Chowk).", status: "resolved", reported_at: tsAgo(5, 7, 20) },
]);

// ── documents ─────────────────────────────────────────────────────────
const docs: Record<string, unknown>[] = [
  { kind: "character_certificate", student: ayesha.id, title: "Character certificate · Ayesha Malik", ago: 20 },
  { kind: "id_card", student: ayesha.id, title: "Student ID card 2026–27 · Ayesha Malik", ago: 90 },
  { kind: "completion_certificate", student: 400, title: "Completion certificate · Grade 5", ago: 140 },
  { kind: "leaving_certificate", student: 815, title: "School leaving certificate", ago: 12 },
  { kind: "offer_letter", employee: 30, title: "Offer letter · Teacher (Chemistry)", ago: 33 },
  { kind: "appointment_letter", employee: 30, title: "Appointment letter · Teacher (Chemistry)", ago: 25 },
  { kind: "character_certificate", student: 102, title: "Character certificate", ago: 6 },
  { kind: "id_card", student: hamza.id, title: "Student ID card 2026–27 · Hamza Malik", ago: 90 },
  { kind: "report_card", student: ayesha.id, title: "First term report card", ago: 40 },
];
insert("documents", docs.map((d, i) => ({
  school_id: S, kind: d.kind, serial_no: `CED-${String(2026)}-${String(i + 101).padStart(4, "0")}`, verify_code: `CDR${(7919 * (i + 13)).toString(36).toUpperCase()}${i}`,
  student_id: (d.student as number) ?? null, employee_id: (d.employee as number) ?? null, title: d.title, data: raw(`'{}'::jsonb`), status: "issued", issued_by: 3, issued_at: tsAgo(d.ago as number, 11),
})));
insert("document_templates", [
  { school_id: S, kind: "completion_certificate", name: "Completion certificate", body: "This is to certify that {{student_name}}, son/daughter of {{guardian_name}}, has successfully completed {{class_name}} at {{school_name}} during the academic year {{academic_year}}.", settings: raw(`'{"border":"classic","signatories":["Principal","Registrar"]}'::jsonb`) },
  { school_id: S, kind: "character_certificate", name: "Character certificate", body: "This is to certify that {{student_name}}, bearing admission number {{admission_no}}, has been a student of this school. To the best of our knowledge, {{pronoun}} bears a good moral character and has not taken part in any activity against the school or the state.", settings: raw(`'{"border":"classic","signatories":["Principal"]}'::jsonb`) },
  { school_id: S, kind: "id_card", name: "Student ID card", body: "", settings: raw(`'{"color":"#0d5f59","showBloodGroup":true,"showQr":true,"validity":"2026–27"}'::jsonb`) },
  { school_id: S, kind: "offer_letter", name: "Offer letter", body: "Dear {{employee_name}},\\n\\nWe are pleased to offer you the position of {{designation}} in the {{department}} department at {{school_name}}, with a monthly gross salary of {{salary}}. Please confirm your acceptance by {{deadline}}.", settings: raw(`'{}'::jsonb`) },
  { school_id: S, kind: "appointment_letter", name: "Appointment letter", body: "Dear {{employee_name}},\\n\\nFurther to your acceptance, you are appointed as {{designation}} with effect from {{joining_date}}. You will be on probation for three months.", settings: raw(`'{}'::jsonb`) },
]);

// ── communication ─────────────────────────────────────────────────────
insert("notices", [
  { school_id: S, title: "Parent–teacher meeting for Grades 6–8", body: "Parents are invited to meet class teachers this Saturday from 10:00 to 13:00. Please bring the student diary.", audience: "parents", author_id: 2, pinned: true, published_at: tsAgo(1, 9) },
  { school_id: S, title: "Winter uniform from next Monday", body: "Students will switch to the winter uniform (navy blazer and sweater) from next Monday.", audience: "all", author_id: 2, published_at: tsAgo(3, 12) },
  { school_id: S, title: "Mid-term results publish next week", body: "Mid-term assessment results will be available on the parent and student portals next week.", audience: "students", author_id: 3, published_at: tsAgo(2, 15) },
  { school_id: S, title: "Smog advisory: outdoor PE suspended", body: "Due to the smog advisory, outdoor PE and assemblies are suspended until further notice.", audience: "all", author_id: 2, pinned: true, published_at: tsAgo(0, 7, 30) },
  { school_id: S, title: "Staff training: new attendance devices", body: "All class teachers to attend a 20-minute session on the biometric devices in the staff room on Thursday.", audience: "staff", author_id: 6, published_at: tsAgo(4, 10) },
  { school_id: S, title: "December fee vouchers issued", body: "Fee vouchers for this month have been issued. Pay online through the parent portal or at any HBL branch before the 10th.", audience: "parents", author_id: 5, published_at: tsAgo(3, 9) },
]);
insert("messages", [
  { school_id: S, sender_id: 4, recipient_id: 9, subject: "Ayesha's persuasive writing", body: "Assalam o Alaikum Mr Malik, Ayesha's last letter was excellent. Please encourage her to submit the new persuasive letter by Thursday.", created_at: tsAgo(1, 15, 20) },
  { school_id: S, sender_id: 9, recipient_id: 4, subject: "Re: Ayesha's persuasive writing", body: "Walaikum Assalam, thank you Ms Farah. She is working on it and will submit on time.", created_at: tsAgo(1, 18, 2), read_at: tsAgo(0, 8, 10) },
  { school_id: S, sender_id: 5, recipient_id: 9, subject: "Fee reminder", body: "This is a gentle reminder that this month's fee for Ayesha and Hamza is due by the 10th.", created_at: tsAgo(0, 9, 0) },
  { school_id: S, sender_id: 2, recipient_id: 4, subject: "Cover for Grade 6A period 3", body: "Farah, can you cover Grade 6A English period 3 today? Thanks.", created_at: tsAgo(0, 8, 15) },
  { school_id: S, sender_id: 6, recipient_id: 2, subject: "Payroll draft ready", body: "The payroll draft for this month is ready for your approval.", created_at: tsAgo(0, 10, 0) },
]);
const notif: Record<string, unknown>[] = [];
const addN = (user_id: number, title: string, body: string, link: string, ago: number, read = false) => notif.push({ user_id, title, body, link, created_at: tsAgo(ago, 8 + (notif.length % 8), 5), read_at: read ? tsAgo(ago, 18) : null });
addN(2, "3 applications need review", "ADM-2026-084 is ready for principal approval.", "/admin/admissions", 0);
addN(2, "Fee recovery below target", "Collection is at 76% for this month.", "/admin/fees", 0);
addN(2, "Biometric device offline", "Senior block west has not synced since yesterday.", "/admin/attendance/devices", 0);
addN(2, "Payroll draft ready", "Approve this month's payroll.", "/admin/payroll", 0, true);
addN(9, "Fee due in 6 days", "This month's fee for Ayesha and Hamza is due.", "/parent/fees", 0);
addN(9, "New homework for Ayesha", "Persuasive letter to the editor · due in 2 days", "/parent/child", 1);
addN(9, "Bus R-01 is on the way", "Drop trip started 18 minutes ago.", "/parent/transport", 0);
addN(10, "New homework", "Persuasive letter to the editor", "/student/homework", 1);
addN(10, "Result published", "First Term Examination results are available.", "/student/results", 40, true);
addN(4, "Mid-term marks pending", "Enter Mid-Term English marks for Grade 6A.", "/teacher/gradebook", 0);
addN(5, "12 families need a reminder", "PKR 180,000 is past due.", "/accountant/invoices", 0);
addN(6, "3 leave requests pending", "Review and approve leave requests.", "/hr/leave", 0);
addN(7, "8 books overdue", "Send reminders to borrowers.", "/library/issue", 0);
addN(8, "Vehicle LED-18-5560 fitness expired", "Renew the fitness certificate.", "/transport/vehicles", 0);
addN(1, "2 signup requests ready", "Approve and provision tenants.", "/platform/signup-requests", 0);
insert("notifications", notif);
insert("notification_templates", [
  { school_id: S, key: "fee_due", name: "Fee due reminder", channel: "sms", body: "Dear {{guardian_name}}, fee of {{amount}} for {{student_name}} is due on {{due_date}}. Pay online: {{link}} – {{school_name}}" },
  { school_id: S, key: "fee_due", name: "Fee due reminder", channel: "email", subject: "Fee due for {{student_name}}", body: "Dear {{guardian_name}},\\n\\nThe fee of {{amount}} for {{student_name}} is due on {{due_date}}.\\n\\nRegards,\\n{{school_name}}" },
  { school_id: S, key: "absent_alert", name: "Absence alert", channel: "sms", body: "{{student_name}} is marked absent today ({{date}}). Please contact the school if this is unexpected." },
  { school_id: S, key: "payment_received", name: "Payment received", channel: "whatsapp", body: "Payment of {{amount}} received for {{student_name}}. Receipt {{receipt_no}}. Thank you!" },
  { school_id: S, key: "result_published", name: "Result published", channel: "push", body: "{{exam_name}} results for {{student_name}} are now available." },
  { school_id: S, key: "bus_arriving", name: "Bus arriving", channel: "push", body: "Bus {{route}} is 5 minutes from {{stop}}.", enabled: false },
]);

insert("notification_jobs", [
  { school_id: S, template_id: 1, channel: "sms", audience: "outstanding", title: "Fee due reminder", body: "Fee reminder sent to parents with outstanding fees.", scheduled_for: tsAgo(7, 9), status: "sent", recipients: 412, delivered: 398, created_by: 5, sent_at: tsAgo(7, 9) },
  { school_id: S, template_id: 2, channel: "sms", audience: "absent_today", title: "Absence alert", body: "Absence alerts for students marked absent.", scheduled_for: tsAgo(1, 10), status: "sent", recipients: 71, delivered: 69, created_by: 2, sent_at: tsAgo(1, 10) },
  { school_id: S, template_id: 4, channel: "push", audience: "all_parents", title: "Result published", body: "First Term results are available.", scheduled_for: tsAgo(14, 16), status: "sent", recipients: 1180, delivered: 1180, created_by: 2, sent_at: tsAgo(14, 16) },
]);

// ── settings & permissions ────────────────────────────────────────────
insert("school_settings", [
  { school_id: S, key: "localization", value: raw(`'{"languages":["en","ur"],"default":"en","alternate":"ur","direction":"auto","timezone":"Asia/Karachi","dateFormat":"DD MMM YYYY","numberFormat":"1,234,567.89","currency":"PKR","rtlForUrdu":true}'::jsonb`) },
  { school_id: S, key: "security", value: raw(`'{"mfaRequiredRoles":[],"sessionTimeoutMinutes":60,"passwordMinLength":10,"ipAllowlist":[],"retentionYears":7}'::jsonb`) },
  { school_id: S, key: "ai", value: raw(`'{"enabled":true,"allowStudentData":true,"allowFinanceData":true,"allowedRoles":["school_admin","accountant"],"retentionDays":30,"approvalRequired":true}'::jsonb`) },
  { school_id: S, key: "branding", value: raw(`'{"primary":"#0d5f59","logoText":"SP","tagline":"Learning with character"}'::jsonb`) },
]);
const perms: Record<string, unknown>[] = [
  ...ROLE_PERMISSION_KEYS.map((p) => ({ school_id: S, role: raw(`'school_admin'::user_role`), permission: p, allowed: true })),
  ...defaultRolePermissionRows(S).map((r) => ({ ...r, role: raw(`'${r.role}'::user_role`) })),
];
insert("role_permissions", perms);

// ── audit log ─────────────────────────────────────────────────────────
const auditRows: Record<string, unknown>[] = [
  { school_id: null, user_id: 1, action: "tenant.suspend", entity: "school", entity_id: "9", severity: "warning", details: raw(`'{"reason":"Invoice overdue 45 days"}'::jsonb`), ip: "39.32.11.4", created_at: tsAgo(2, 11) },
  { school_id: 1, user_id: 2, action: "auth.login", entity: "user", entity_id: "2", severity: "info", ip: "182.185.4.21", created_at: tsAgo(0, 8, 2) },
  { school_id: 1, user_id: null, action: "auth.failed_login", entity: "user", entity_id: "accounts@cedar.edu.pk", severity: "warning", details: raw(`'{"attempts":4}'::jsonb`), ip: "103.255.4.90", created_at: tsAgo(0, 7, 31) },
  { school_id: 1, user_id: 5, action: "payment.reverse", entity: "payment", entity_id: "RCPT-000040", severity: "warning", ip: "182.185.4.33", created_at: tsAgo(1, 13) },
  { school_id: 3, user_id: null, action: "sync.biometric_failed", entity: "device", entity_id: "ZK-F22-1102", severity: "critical", ip: "", created_at: tsAgo(0, 6, 15) },
  { school_id: null, user_id: 1, action: "plan.update", entity: "subscription_plan", entity_id: "3", severity: "info", created_at: tsAgo(5, 10) },
  { school_id: 1, user_id: 3, action: "admission.review", entity: "application", entity_id: "ADM-2026-084", severity: "info", created_at: tsAgo(11, 9, 18) },
  { school_id: 2, user_id: 11, action: "export.students", entity: "report", entity_id: "students.csv", severity: "info", created_at: tsAgo(1, 16) },
  { school_id: null, user_id: null, action: "security.rate_limit", entity: "api", entity_id: "/api/auth/login", severity: "critical", details: raw(`'{"ip":"45.12.9.1","requests":620}'::jsonb`), ip: "45.12.9.1", created_at: tsAgo(0, 3, 40) },
  { school_id: 5, user_id: null, action: "tenant.backup", entity: "school", entity_id: "5", severity: "info", created_at: tsAgo(0, 2) },
];
insert("audit_log", auditRows.map((r) => ({ details: raw(`'{}'::jsonb`), ip: "", ...r })));
insert("support_tickets", [
  { school_id: 1, user_id: 5, subject: "JazzCash settlement missing for 2 payments", body: "Two online payments from yesterday are not in the settlement file.", priority: "high", status: "open", created_at: tsAgo(0, 9, 30) },
  { school_id: 1, user_id: 2, subject: "Add Urdu translation for report cards", body: "Parents asked for Urdu labels on report cards.", priority: "normal", status: "pending", created_at: tsAgo(6, 11) },
  { school_id: 1, user_id: 4, subject: "Gradebook export to Excel", body: "Can we export the gradebook for a section?", priority: "low", status: "resolved", created_at: tsAgo(14, 12) },
]);

// users for remaining guardians/students aren't created (portal accounts only for demo users)
insert(
  "users",
  users.map((u) => ({ id: u.id, school_id: u.school_id, name: u.name, email: u.email, phone: u.phone, password_hash: HASH, role: raw(`'${u.role}'::user_role`), status: "active", mfa_enabled: u.mfa_enabled ?? false, created_at: tsAgo(200) })),
);
void nextUserId;

// users must exist before FK-bearing rows: move the users insert to the top
const usersSql = out.pop()!;
const schoolsIdx = out.findIndex((s) => s.startsWith("insert into academic_years"));
out.splice(schoolsIdx + 1, 0, usersSql);

// ── workflow screens added later in the design ─────────────────────────
out.push(`update users set onboarded_at = created_at;
update campuses set head_user_id = 2 where id = 1;
update campuses set head_user_id = 3 where id = 2;
update schools set board = 'BISE Lahore', setup_completed_at = now() - interval '200 days' where id = ${S};
update students set campus_id = case when section_id in (select s.id from sections s join classes c on c.id = s.class_id where c.grade_level <= 5) then 2 else 1 end where school_id = ${S};
update support_tickets set category = case id when 1 then 'payments' when 2 then 'feature' else 'reports' end;`);
// last year's classes (one grade lower, same section letter), so the academic-year filter has a past year to show
out.push(`insert into student_enrollments (school_id, student_id, academic_year_id, section_id, roll_no, status, source, started_on, ended_on)
select s.school_id, s.id, y.id, p.id, s.roll_no, 'completed', 'admission', greatest(y.starts_on, s.joined_on), y.ends_on
from students s join sections se on se.id = s.section_id join classes c on c.id = se.class_id
join classes pc on pc.school_id = s.school_id and pc.grade_level = c.grade_level - 1 join sections p on p.class_id = pc.id and p.name = se.name
join academic_years y on y.school_id = s.school_id and y.name = '2025–26'
where s.school_id = ${S} and s.joined_on <= y.ends_on;
update student_enrollments e set previous_enrollment_id = p.id, source = 'promotion' from student_enrollments p
where p.student_id = e.student_id and p.academic_year_id < e.academic_year_id and e.school_id = ${S};
insert into student_transfers (school_id, student_id, kind, from_campus_id, to_campus_id, effective_on, reason, dues, created_by, created_at)
select ${S}, s.id, 'transfer', 2, 1, current_date - 95 + (row_number() over (order by s.id))::int * 20, 'Moved up from Junior Campus to Grade 6', 0, 2,
  (current_date - 105 + (row_number() over (order by s.id))::int * 20) + time '10:00'
from (select s.id from students s join sections se on se.id = s.section_id join classes c on c.id = se.class_id where s.school_id = ${S} and c.grade_level = 6 order by s.id desc limit 5) s;`);
insert("coordinator_grants", [{ user_id: 12, school_id: S, campus_id: 1, students: true, staff: true, finance: false, credentials: false, updated_by: 2 }]);
insert("support_replies", [
  { ticket_id: 1, user_id: 1, body: "Thanks Kashif. We have asked JazzCash for the settlement file and will update you within 24 hours.", created_at: tsAgo(0, 11) },
  { ticket_id: 2, user_id: 1, body: "Urdu labels are planned. Could you share which report card fields matter most to parents?", created_at: tsAgo(5, 10) },
  { ticket_id: 2, user_id: 2, body: "Subject names, grade and teacher remarks.", created_at: tsAgo(4, 9) },
  { ticket_id: 3, user_id: 1, body: "Gradebook export is now available from Reports > Gradebook.", created_at: tsAgo(12, 15) },
]);
insert("complaints", [
  { school_id: S, kind: "teacher", category: "Facilities", subject: "Projector in S-6A not working", body: "The projector has not turned on since Monday, lessons are affected.", status: "open", raised_by: 4, created_at: tsAgo(1, 10) },
  { school_id: S, kind: "student", category: "Timetable", subject: "Two tests on the same day", body: "Grade 9 has Physics and Maths tests on Thursday.", status: "in_review", raised_by: 10, assigned_to: 12, created_at: tsAgo(3, 12) },
  { school_id: S, kind: "teacher", category: "Attendance", subject: "Check-in time recorded wrongly", body: "My check-in shows 08:22 but I arrived at 08:02.", status: "resolved", resolution: "Corrected after reviewing gate log.", raised_by: 4, assigned_to: 6, created_at: tsAgo(6, 9), resolved_at: tsAgo(5, 14) },
  { school_id: S, kind: "parent", category: "Transport", subject: "Bus arrives late at Model Town stop", body: "Route 2 has been 15 minutes late this week.", status: "open", raised_by: 9, created_at: tsAgo(2, 8) },
]);
insert("course_content", [
  { school_id: S, section_id: 16, subject_id: 1, teacher_id: 1, topic: "Fractions and decimals", kind: "notes", body: "Summary notes with worked examples on converting fractions to decimals.", status: "published", created_at: tsAgo(10) },
  { school_id: S, section_id: 16, subject_id: 1, teacher_id: 1, topic: "Ratio practice worksheet", kind: "worksheet", body: "Twenty practice questions on ratio and proportion. Answers on the last page.", status: "published", created_at: tsAgo(4) },
  { school_id: S, section_id: 17, subject_id: 1, teacher_id: 1, topic: "Algebra basics video", kind: "video", body: "Short video on expressions and like terms.", url: "https://www.khanacademy.org/math/algebra-basics", status: "published", created_at: tsAgo(3) },
  { school_id: S, section_id: 19, subject_id: 1, teacher_id: 1, topic: "Linear equations slides", kind: "slides", body: "Slides for next week’s lesson.", status: "draft", created_at: tsAgo(1) },
]);
out.push(`insert into qr_sessions (school_id, campus_id, code, mode, scan_out_required, expires_at, status, scans, created_by, created_at) values
(${S}, 1, 'demo-qr-active', 'both', true, now() + interval '45 minutes', 'active', 18, 6, now() - interval '75 minutes'),
(${S}, 1, 'demo-qr-expired', 'check_in', true, now() - interval '1 day' + interval '2 hours', 'expired', 24, 6, now() - interval '1 day'),
(${S}, 2, 'demo-qr-invalid', 'check_in', false, now() - interval '2 days' + interval '2 hours', 'invalidated', 0, 2, now() - interval '2 days');`);
insert("attendance_corrections", [
  { school_id: S, employee_id: 1, on_date: daysAgo(5), field: "check_in", old_value: "08:22", new_value: "08:02", reason: "Gate log shows arrival at 08:02; device clock was ahead.", actor_id: 6, created_at: tsAgo(5, 14) },
  { school_id: S, employee_id: 2, on_date: daysAgo(6), field: "status", old_value: "absent", new_value: "present", reason: "Was on exam duty at Junior Campus.", actor_id: 6, created_at: tsAgo(6, 15) },
  { school_id: S, employee_id: 3, on_date: daysAgo(7), field: "check_out", old_value: "", new_value: "15:10", reason: "Forgot to scan out; confirmed by vice principal.", actor_id: 2, created_at: tsAgo(7, 16) },
]);
out.push(`insert into exam_schedule (exam_id, class_id, subject_id, on_date, starts_at, duration_min, room)
select 3, c.id, sub.subject_id, (select starts_on from exams where id = 3) + ((sub.rn - 1) * 2)::int, '09:00', 120, 'Exam Hall'
from classes c
join lateral (select ss.subject_id, row_number() over (order by ss.subject_id) as rn from (select distinct ss.subject_id from section_subjects ss join sections se on se.id = ss.section_id where se.class_id = c.id) ss) sub on true
where c.school_id = ${S} and c.grade_level between 6 and 10;`);

// both demo schools pass students at 40%
out.push(`insert into passing_policies (school_id, academic_year_id, percent) select school_id, id, 40 from academic_years;`);

// class teachers have held their sections since the year began
out.push(`update teacher_assignments a set starts_on = y.starts_on from academic_years y where y.school_id = a.school_id and y.is_current;`);

// reset sequences
const tables = ["subscription_plans", "schools", "subscriptions", "platform_invoices", "signup_requests", "campuses", "academic_years", "users", "employees", "classes", "sections", "subjects", "section_subjects", "guardians", "students", "timetable_slots", "calendar_events", "applications", "application_checks", "attendance", "staff_attendance", "biometric_devices", "attendance_exceptions", "exams", "exam_marks", "homework", "homework_submissions", "fee_structures", "concessions", "invoices", "invoice_lines", "payments", "refunds", "expenses", "cash_book", "payment_accounts", "leave_requests", "payroll_runs", "payslips", "books", "book_loans", "routes", "route_stops", "vehicles", "transport_assignments", "trips", "trip_boardings", "trip_incidents", "documents", "document_templates", "notices", "messages", "notifications", "notification_templates", "audit_log", "support_tickets", "support_replies", "complaints", "course_content", "qr_sessions", "attendance_corrections", "exam_schedule"];
const reset = tables.map((t) => `select setval(pg_get_serial_sequence('${t}','id'), coalesce((select max(id) from ${t}), 1));`).join("\n") +
  // admission numbers continue after the seeded ones
  "\ninsert into identity_counters (school_id, kind, last_value) select school_id, 'admission', coalesce(max(nullif(regexp_replace(admission_no, '\\D', '', 'g'), '')::bigint), 1000)::int from students group by school_id on conflict (school_id, kind) do update set last_value = excluded.last_value;" +
  "\nselect assign_institutional_email(id) from users where school_id is not null order by id;" +
  // The demo people have proved the email they sign in with, so password reset can be tried right away.
  "\ninsert into user_emails (user_id, kind, address, verified_at) select id, 'personal', lower(email), created_at from users where not exists (select 1 from user_identities i where i.value = lower(users.email));";

const truncate = `truncate ${[...tables, "payment_gateways", "payment_proofs", "uploads", "payment_exceptions", "passing_policies", "passing_policy_changes", "teacher_assignments", "sessions", "auth_tokens", "cover_assignments", "notification_jobs", "school_settings", "role_permissions", "ai_messages", "contact_requests", "coordinator_grants", "student_transfers", "restore_requests", "application_files", "learners", "identity_counters", "enrollment_events", "user_identities", "user_emails", "payment_requests", "payment_webhook_events", "finance_events", "subscription_events", "promotion_events", "exam_mark_history"].join(", ")} restart identity cascade;`;

const sql = `-- Generated by scripts/generate-seed.ts. Do not edit by hand.\nbegin;\n${truncate}\n${out.join("\n\n")}\n${reset}\ncommit;\n`;
const target = join(process.cwd(), "db", "seed.sql");
writeFileSync(target, sql);
console.log(`Wrote ${target} (${(sql.length / 1024).toFixed(0)} KB, ${students.length} students, ${employees.length} employees, ${guardians.length} guardians)`);
