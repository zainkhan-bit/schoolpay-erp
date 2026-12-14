/**
 * Pure identity rules shared by sign-in, account issuing and tests.
 * The database generates student IDs (db/migrations/0017_identity.sql); these helpers validate and format them.
 */

/** Luhn check digit for a string of digits (same algorithm as the SQL luhn_digit()). */
export function luhnDigit(digits: string) {
  let sum = 0;
  let double = true;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return (10 - (sum % 10)) % 10;
}

/** A SchoolPay student ID: 8–12 digits whose last digit is the Luhn check digit of the rest. */
export function isStudentUid(value: string) {
  if (!/^[0-9]{8,12}$/.test(value)) return false;
  return luhnDigit(value.slice(0, -1)) === Number(value.at(-1));
}

export type LoginIdentifier = { kind: "email"; value: string } | { kind: "student_id"; value: string } | { kind: "invalid" };

/** What someone typed in the sign-in box: an email address (personal or institutional) or a SchoolPay student ID. */
export function parseLoginIdentifier(raw: string): LoginIdentifier {
  const v = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (v.includes("@")) return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(v) ? { kind: "email", value: v } : { kind: "invalid" };
  const digits = v.replace(/-/g, "");
  if (isStudentUid(digits)) return { kind: "student_id", value: digits };
  return { kind: "invalid" };
}

/** Hostname rules for a school's institutional domain, e.g. cedar.edu.pk. */
export function normalizeDomain(raw: string) {
  const d = raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^@/, "");
  return /^(?=.{4,100}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(d) ? d : null;
}

/** Default domain for schools that have not set their own: <slug>.schoolpay.pk */
export const defaultDomain = (slug: string) => `${slug.replace(/[^a-z0-9-]/g, "").slice(0, 40) || "school"}.schoolpay.pk`;

export type IdentityAudience = "students" | "staff" | "parents";

/** Sub-domain per audience: students.cedar.edu.pk, staff.cedar.edu.pk, parents.cedar.edu.pk */
export const audienceFor = (role: string): IdentityAudience =>
  role === "student" ? "students" : role === "parent" ? "parents" : "staff";

const STAFF_PREFIX: Record<string, string> = {
  school_admin: "adm", teacher: "tch", accountant: "acc", hr_officer: "hr", librarian: "lib",
  transport_manager: "trn", coordinator: "crd",
};

/** Local part of an institutional address. Students use their permanent ID; staff and parents a role prefix and a school counter. */
export function localPart(role: string, opts: { uid?: string; serial?: number }) {
  if (role === "student") {
    if (!opts.uid || !isStudentUid(opts.uid)) throw new Error("A student address needs a valid student ID");
    return opts.uid;
  }
  const n = String(opts.serial ?? 0).padStart(5, "0");
  return role === "parent" ? `parent${n}` : `${STAFF_PREFIX[role] ?? "stf"}${n}`;
}

export const institutionalEmail = (role: string, domain: string, opts: { uid?: string; serial?: number }) =>
  `${localPart(role, opts)}@${audienceFor(role)}.${domain}`;

/** Mirrors SQL format_identity(): tokens {SEQ} / {SEQ:n}, {YYYY}, {YY}. */
export function formatIdentity(fmt: string, n: number, on = new Date()) {
  const f = fmt.includes("{SEQ") ? fmt : `${fmt}{SEQ}`;
  const yyyy = String(on.getFullYear());
  return f
    .replace(/\{SEQ(?::(\d{1,2}))?\}/g, (_, pad) => String(n).padStart(Number(pad ?? 0), "0"))
    .replaceAll("{YYYY}", yyyy)
    .replaceAll("{YY}", yyyy.slice(2));
}

/** Admission number formats a school may choose: printable characters, one sequence token, at most 30 characters. */
export function validAdmissionFormat(fmt: string) {
  return /^[A-Za-z0-9/_\-{}.:]{1,30}$/.test(fmt) && (fmt.match(/\{SEQ(:\d{1,2})?\}/g) ?? []).length === 1 && !/\{(?!SEQ|YYYY\}|YY\})/.test(fmt);
}
