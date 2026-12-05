/** Pure helpers for the academic calendar: month grids, audiences and standard dates. */

export const KINDS = {
  term: { label: "Term date", tone: "brand" },
  holiday: { label: "Holiday", tone: "coral" },
  exam: { label: "Exam", tone: "amber" },
  ptm: { label: "Parent-teacher meeting", tone: "blue" },
  meeting: { label: "Staff meeting", tone: "gray" },
  event: { label: "Event", tone: "mint" },
  sports: { label: "Sports", tone: "mint" },
  cover: { label: "Cover", tone: "gray" },
} as const;
export type Kind = keyof typeof KINDS;
export const EDITABLE_KINDS = ["term", "holiday", "exam", "ptm", "meeting", "event", "sports"] as const;

export const AUDIENCES = { all: "Everyone", staff: "All staff", teachers: "Teachers only", parents: "Parents", students: "Students" } as const;
export type Audience = keyof typeof AUDIENCES;

const STAFF = ["accountant", "hr_officer", "librarian", "transport_manager", "coordinator"];

/** Which audiences a role is allowed to see. */
export function audiencesFor(role: string): Audience[] {
  if (role === "school_admin") return ["all", "staff", "teachers", "parents", "students"];
  if (role === "teacher") return ["all", "staff", "teachers"];
  if (role === "parent") return ["all", "parents"];
  if (role === "student") return ["all", "students"];
  if (STAFF.includes(role)) return ["all", "staff"];
  return ["all"];
}

/** Roles that receive a notification for an event with this audience. */
export function rolesFor(audience: Audience): string[] {
  return {
    all: ["school_admin", "teacher", ...STAFF, "parent", "student"],
    staff: ["school_admin", "teacher", ...STAFF],
    teachers: ["school_admin", "teacher"],
    parents: ["school_admin", "parent"],
    students: ["school_admin", "student"],
  }[audience];
}

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** Parse "YYYY-MM", falling back to the month of `today`. */
export function parseMonth(m: string | undefined, today: string): { year: number; month: number } {
  const s = m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : today.slice(0, 7);
  return { year: Number(s.slice(0, 4)), month: Number(s.slice(5, 7)) };
}

export function monthKey(year: number, month: number, delta = 0) {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** Weeks (Monday first) covering the month; days outside the month are included to fill each week. */
export function monthGrid(year: number, month: number): { day: string; inMonth: boolean }[][] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const start = new Date(first.getTime() - ((first.getUTCDay() + 6) % 7) * 86400000);
  const weeks: { day: string; inMonth: boolean }[][] = [];
  for (let d = start; weeks.length < 6; ) {
    const week = [];
    for (let i = 0; i < 7; i++, d = new Date(d.getTime() + 86400000)) week.push({ day: iso(d), inMonth: d.getUTCMonth() === month - 1 });
    weeks.push(week);
    if (d.getUTCMonth() !== month - 1 && d > first) break;
  }
  return weeks;
}

/** Fixed-date national holidays in Pakistan (Islamic holidays move each year and are added by hand). */
export const NATIONAL_HOLIDAYS: [string, string][] = [
  ["02-05", "Kashmir Solidarity Day"],
  ["03-23", "Pakistan Day"],
  ["05-01", "Labour Day"],
  ["05-28", "Youm-e-Takbeer"],
  ["08-14", "Independence Day"],
  ["11-09", "Iqbal Day"],
  ["12-25", "Quaid-e-Azam Day"],
];

/** Standard dates that fall inside an academic year: term start and end, plus national holidays. */
export function standardDates(startsOn: string, endsOn: string, yearName: string): { title: string; kind: Kind; day: string }[] {
  const out: { title: string; kind: Kind; day: string }[] = [
    { title: `First day of ${yearName}`, kind: "term", day: startsOn },
    { title: `Last day of ${yearName}`, kind: "term", day: endsOn },
  ];
  for (let y = Number(startsOn.slice(0, 4)); y <= Number(endsOn.slice(0, 4)); y++) {
    for (const [md, title] of NATIONAL_HOLIDAYS) {
      const day = `${y}-${md}`;
      if (day >= startsOn && day <= endsOn) out.push({ title, kind: "holiday", day });
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}
