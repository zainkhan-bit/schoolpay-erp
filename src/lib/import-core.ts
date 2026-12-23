/** Pure rules of the "Move from Excel" wizard: columns, dates, amounts, class names and what makes a row ready. No database. */

export type SheetKind = "students" | "fees" | "balances";
type Field = { key: string; label: string; required?: boolean; aliases: string[]; example: string; help?: string };

export const FIELDS: Record<SheetKind, Field[]> = {
  students: [
    { key: "admission_no", label: "Admission number", aliases: ["admission no", "adm no", "gr no", "gr number", "registration no", "reg no", "roll id", "student id"], example: "CPS-0101", help: "Leave empty and SchoolPay gives the student a number." },
    { key: "full_name", label: "Student name", required: true, aliases: ["full name", "name", "student", "student full name"], example: "Sana Tariq" },
    { key: "gender", label: "Gender", required: true, aliases: ["sex", "m/f"], example: "Female", help: "Female or male. F, M, girl and boy also work." },
    { key: "date_of_birth", label: "Date of birth", required: true, aliases: ["dob", "birth date", "birthday", "d.o.b"], example: "12/04/2015", help: "Day first: 12/04/2015 is 12 April." },
    { key: "class", label: "Class", required: true, aliases: ["class name", "grade", "class section", "class & section", "class/section", "standard"], example: "Grade 5" },
    { key: "section", label: "Section", aliases: ["sec", "section name"], example: "A", help: "Leave empty when the class column already says 5A." },
    { key: "roll_no", label: "Roll number", aliases: ["roll no", "roll", "class roll no"], example: "1" },
    { key: "joined_on", label: "Admission date", aliases: ["date of admission", "joining date", "joined on", "admitted on"], example: "01/04/2023" },
    { key: "guardian_name", label: "Guardian name", required: true, aliases: ["father name", "father's name", "parent name", "guardian", "father"], example: "Tariq Mehmood" },
    { key: "guardian_relationship", label: "Relationship", aliases: ["relation", "guardian relation"], example: "Father" },
    { key: "guardian_phone", label: "Guardian phone", required: true, aliases: ["phone", "mobile", "contact", "contact no", "father mobile", "cell no", "mobile no", "phone no", "guardian mobile"], example: "0300 5551234", help: "Children with the same guardian phone are linked as brothers and sisters." },
    { key: "guardian_cnic", label: "Guardian CNIC", aliases: ["cnic", "father cnic", "nic"], example: "35202-1234567-1" },
    { key: "guardian_email", label: "Guardian email", aliases: ["email", "father email", "parent email"], example: "" },
    { key: "address", label: "Address", aliases: ["home address", "residence"], example: "House 12, Street 4, Lahore" },
    { key: "monthly_fee", label: "Monthly fee", aliases: ["fee", "tuition fee", "fee per month", "monthly tuition"], example: "5000", help: "Only compared with the class’s fee structure. It doesn’t set the fee." },
    { key: "opening_balance", label: "Opening balance", aliases: ["arrears", "balance", "dues", "outstanding", "previous balance", "pending dues", "balance due"], example: "7500", help: "What the family still owes on the cutover date." },
    { key: "source_ref", label: "Your reference", aliases: ["reference", "ledger no", "ledger folio", "folio", "ref"], example: "Ledger 14", help: "Kept with the record, so staff can find the line in the old register." },
  ],
  fees: [
    { key: "class", label: "Class", required: true, aliases: ["class name", "grade"], example: "Grade 5" },
    { key: "fee_name", label: "Fee name", required: true, aliases: ["fee", "fee head", "head", "description", "particulars"], example: "Tuition fee" },
    { key: "amount", label: "Amount", required: true, aliases: ["fee amount", "rs", "pkr", "rate"], example: "5000" },
    { key: "frequency", label: "How often", aliases: ["frequency", "billing", "period", "type"], example: "Monthly", help: "Monthly, termly, yearly or once. Empty means monthly." },
  ],
  balances: [
    { key: "admission_no", label: "Admission number", required: true, aliases: ["admission no", "adm no", "gr no", "registration no", "reg no"], example: "CPS-0101" },
    { key: "opening_balance", label: "Opening balance", required: true, aliases: ["arrears", "balance", "dues", "outstanding", "amount", "balance due", "pending dues"], example: "7500" },
    { key: "source_ref", label: "Your reference", aliases: ["reference", "ledger no", "folio", "ref"], example: "Ledger 14" },
  ],
};

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Guesses which column holds which field: exact names first, then known other names. Each column is used once. */
export function guessColumns(kind: SheetKind, headers: string[]): Record<string, string> {
  const out: Record<string, string> = {}, used = new Set<string>();
  const take = (test: (f: Field, header: string) => boolean) => {
    for (const f of FIELDS[kind]) {
      if (out[f.key]) continue;
      const h = headers.find((x) => x && !used.has(x) && test(f, plain(x)));
      if (h) { out[f.key] = h; used.add(h); }
    }
  };
  take((f, h) => h === plain(f.key) || h === plain(f.label));
  take((f, h) => f.aliases.some((a) => plain(a) === h));
  return out;
}

export function guessKind(name: string, headers: string[]): SheetKind | "ignore" {
  const score = (k: SheetKind) => { const got = guessColumns(k, headers); return FIELDS[k].filter((f) => f.required).every((f) => got[f.key]) ? Object.keys(got).length + 1 : 0; };
  if (/instruction|read ?me|help|note/i.test(name)) return "ignore";
  if (score("students")) return "students";
  if (/fee|structure/i.test(name) && score("fees")) return "fees";
  if (score("fees") >= score("balances") && score("fees")) return "fees";
  if (score("balances")) return "balances";
  return guessColumns("students", headers).full_name ? "students" : "ignore";
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Reads 2015-04-12, 12/04/2015, 12-4-15 and 12 Apr 2015, day first. Returns null when it is not a real date. */
export function readDate(text: string, today: string): string | null {
  const s = text.trim().replace(/[T ]00:00(:00)?(\.0+)?Z?$/, "");
  let y = 0, m = 0, d = 0, x: RegExpMatchArray | null;
  if ((x = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) [y, m, d] = [Number(x[1]), Number(x[2]), Number(x[3])];
  else if ((x = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})$/))) [d, m, y] = [Number(x[1]), Number(x[2]), Number(x[3])];
  else if ((x = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[-/. ]*([a-z]{3,9})[-/., ]*(\d{4}|\d{2})$/i))) [d, m, y] = [Number(x[1]), MONTHS.indexOf(x[2].slice(0, 3).toLowerCase()) + 1, Number(x[3])];
  else if ((x = s.match(/^([a-z]{3,9})[-/. ]*(\d{1,2})(?:st|nd|rd|th)?[-/., ]+(\d{4})$/i))) [m, d, y] = [MONTHS.indexOf(x[1].slice(0, 3).toLowerCase()) + 1, Number(x[2]), Number(x[3])];
  else return null;
  if (y < 100) y += y > Number(today.slice(2, 4)) ? 1900 : 2000;
  const iso = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const real = new Date(`${iso}T00:00:00Z`);
  return y >= 1900 && m >= 1 && !Number.isNaN(real.getTime()) && real.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Reads Rs 7,500/-, 7500.50, (500) and -. Returns paisa, or null when it is not an amount. */
export function readAmount(text: string): number | null {
  const s = text.trim().replace(/^(pkr|rs\.?)\s*/i, "").replace(/\/-$/, "").trim();
  if (/^(-|–|—|nil|none|n\/a)?$/i.test(s)) return 0;
  const m = s.match(/^(\()?(-)?((?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d{1,2})?)(\))?$/);
  if (!m || Boolean(m[1]) !== Boolean(m[4])) return null;
  const value = Math.round(Number(m[3].replace(/,/g, "")) * 100);
  return m[1] || m[2] ? -value : value;
}

/** 0300 5551234, +92 300 5551234 and 3005551234 (Excel drops the zero) are the same phone. */
export function readPhone(text: string): string | null {
  const digits = text.replace(/\D/g, "").replace(/^0092|^92(?=\d{10}$)/, "0");
  const full = digits.length === 10 && digits.startsWith("3") ? `0${digits}` : digits;
  return full.length >= 10 && full.length <= 13 ? full : null;
}
export const phoneKey = (p: string) => p.replace(/\D/g, "").slice(-10);

export function readGender(text: string): "female" | "male" | null {
  const g = plain(text);
  return ["f", "female", "girl", "g"].includes(g) ? "female" : ["m", "male", "boy", "b"].includes(g) ? "male" : null;
}
const FREQUENCY: Record<string, string> = { "": "monthly", monthly: "monthly", month: "monthly", "per month": "monthly", termly: "termly", term: "termly", quarterly: "termly", yearly: "yearly", annual: "yearly", annually: "yearly", year: "yearly", once: "once", "one time": "once", admission: "once" };

const WORDS: Record<string, number> = { playgroup: 0, "play group": 0, nursery: 0, prep: 0, kg: 0, "kg 1": 0, "kg 2": 0, montessori: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
export type ClassName = { grade: number | null; name: string; section: string };
/** Splits "Grade 6 - A", "6A", "Class Six" and "Nursery B" into class and section. */
export function readClass(cls: string, section = ""): ClassName {
  const text = cls.trim().replace(/^(grade|class|std|standard)\b[\s.:-]*/i, "").trim();
  const sec = section.trim().replace(/^(section|sec)\b[\s.:-]*/i, "").trim().toUpperCase();
  const m = text.match(/^(\d{1,2})(?:st|nd|rd|th)?(?:[\s\-–/().]*([a-z]{1,2}|[a-z]+))?\)?$/i);
  if (m) return { grade: Number(m[1]), name: `Grade ${Number(m[1])}`, section: sec || (m[2] ?? "").toUpperCase() };
  const words = plain(text), whole = WORDS[words];
  if (whole !== undefined) return { grade: whole, name: whole ? `Grade ${whole}` : title(text), section: sec };
  const last = text.match(/^(.*?)[\s\-–/]+([a-z]{1,2})$/i);
  if (last && !sec && WORDS[plain(last[1])] !== undefined) { const g = WORDS[plain(last[1])]; return { grade: g, name: g ? `Grade ${g}` : title(last[1]), section: last[2].toUpperCase() }; }
  return { grade: null, name: title(text), section: sec };
}
const title = (s: string) => s.trim().replace(/\S+/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
/** One key per way of writing a class in the file. "" when the row has none. */
export const classKey = (cls: string, section = "") => [cls, section].map((x) => x.trim().toUpperCase().replace(/\s+/g, " ")).filter(Boolean).join(" · ");

export type SchoolSection = { id: number; class_id: number; class_name: string; grade: number; name: string };
export function matchSection(sections: SchoolSection[], cls: string, section: string): SchoolSection | undefined {
  const c = readClass(cls, section);
  const inClass = sections.filter((s) => plain(s.class_name) === plain(cls) || plain(s.class_name) === plain(c.name) || (c.grade !== null && c.grade > 0 && s.grade === c.grade));
  const wanted = inClass.filter((s) => s.name.toUpperCase() === c.section);
  return wanted.length === 1 ? wanted[0] : !c.section && inClass.length === 1 ? inClass[0] : undefined;
}

export type RowState = "ready" | "fix" | "decide" | "skipped" | "imported" | "failed";
export type StudentData = {
  admission_no: string; full_name: string; gender: "female" | "male"; date_of_birth: string; class_key: string; roll_no: number | null; joined_on: string | null;
  guardian_name: string; guardian_relationship: string; guardian_phone: string; guardian_cnic: string; guardian_email: string; address: string; monthly_fee: number | null; opening_balance: number;
};
export type FeeData = { class_key: string; fee_name: string; amount: number; frequency: string };
export type BalanceData = { admission_no: string; opening_balance: number };
type Read<T> = { data: T; problems: string[] };

const MAX_BALANCE = 10_000_000_00;
function balance(text: string, problems: string[]) {
  const paisa = readAmount(text);
  if (paisa === null) problems.push(`Opening balance “${text}” is not an amount.`);
  else if (paisa < 0) problems.push("The opening balance is negative, so the family has paid in advance. SchoolPay can’t hold an advance: set this to 0 and agree with the family how to use it.");
  else if (paisa > MAX_BALANCE) problems.push("The opening balance is above Rs 10,000,000.");
  return Math.max(0, paisa ?? 0) / 100;
}

export function readStudent(get: (key: string) => string, today: string): Read<StudentData> {
  const problems: string[] = [];
  const required = (key: string, label: string) => { const v = get(key); if (!v) problems.push(`${label} is missing.`); return v; };
  const name = required("full_name", "Student name"), sex = required("gender", "Gender"), dob = required("date_of_birth", "Date of birth");
  if (name && name.length < 3) problems.push("Student name is too short.");
  const gender = readGender(sex);
  if (sex && !gender) problems.push(`Gender “${sex}” is not female or male.`);
  const born = readDate(dob, today);
  if (dob && !born) problems.push(`Date of birth “${dob}” is not a real date. Write day, month, year, for example 12/04/2015.`);
  else if (born && (born >= today || Number(today.slice(0, 4)) - Number(born.slice(0, 4)) > 30)) problems.push(`Date of birth ${born} can’t be right for a student.`);
  const joinedText = get("joined_on"), joined = joinedText ? readDate(joinedText, today) : null;
  if (joinedText && !joined) problems.push(`Admission date “${joinedText}” is not a real date.`);
  else if (joined && joined > today) problems.push("The admission date is in the future.");
  else if (joined && born && joined <= born) problems.push("The admission date is before the date of birth.");
  const cls = required("class", "Class");
  const guardian = required("guardian_name", "Guardian name"), phoneText = required("guardian_phone", "Guardian phone"), phone = readPhone(phoneText);
  if (phoneText && !phone) problems.push(`Guardian phone “${phoneText}” is not a complete number.`);
  const rollText = get("roll_no"), roll = /^\d{1,4}$/.test(rollText) ? Number(rollText) : null;
  if (rollText && roll === null) problems.push(`Roll number “${rollText}” is not a number.`);
  const cnicDigits = get("guardian_cnic").replace(/\D/g, "");
  if (cnicDigits && cnicDigits.length !== 13) problems.push("Guardian CNIC needs 13 digits.");
  const email = get("guardian_email").toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email)) problems.push(`Guardian email “${email}” is not an email address.`);
  const feeText = get("monthly_fee"), fee = feeText ? readAmount(feeText) : null;
  if (feeText && (fee === null || fee < 0)) problems.push(`Monthly fee “${feeText}” is not an amount.`);
  const admission = get("admission_no");
  if (admission.length > 30) problems.push("Admission number is longer than 30 characters.");
  return { problems, data: {
    admission_no: admission, full_name: name, gender: gender ?? "female", date_of_birth: born ?? "", class_key: cls ? classKey(cls, get("section")) : "", roll_no: roll, joined_on: joined,
    guardian_name: guardian, guardian_relationship: title(get("guardian_relationship")) || "Father", guardian_phone: phone ?? "", guardian_cnic: cnicDigits.length === 13 ? `${cnicDigits.slice(0, 5)}-${cnicDigits.slice(5, 12)}-${cnicDigits[12]}` : "",
    guardian_email: email, address: get("address"), monthly_fee: fee === null ? null : fee / 100, opening_balance: balance(get("opening_balance"), problems),
  } };
}

export function readFee(get: (key: string) => string): Read<FeeData> {
  const problems: string[] = [], cls = get("class"), name = get("fee_name"), paisa = readAmount(get("amount")), how = FREQUENCY[plain(get("frequency"))];
  if (!cls) problems.push("Class is missing.");
  if (name.length < 3) problems.push("Fee name is missing.");
  if (!get("amount") || paisa === null || paisa <= 0) problems.push(`Amount “${get("amount")}” is not an amount above zero.`);
  if (!how) problems.push(`“${get("frequency")}” is not monthly, termly, yearly or once.`);
  return { problems, data: { class_key: classKey(cls), fee_name: name, amount: Math.max(0, paisa ?? 0) / 100, frequency: how ?? "monthly" } };
}

export function readBalance(get: (key: string) => string): Read<BalanceData> {
  const problems: string[] = [];
  if (!get("admission_no")) problems.push("Admission number is missing.");
  return { problems, data: { admission_no: get("admission_no"), opening_balance: balance(get("opening_balance"), problems) } };
}

export const nameKey = (s: string) => plain(s).replace(/\s+/g, " ");
export const sameName = (a: string, b: string) => nameKey(a) === nameKey(b);
/** The same student has the same key in every file: by admission number, or by name, birth date and phone when there is none. */
export const studentKey = (d: StudentData) => (d.admission_no ? `adm:${d.admission_no.toUpperCase()}` : `who:${nameKey(d.full_name)}|${d.date_of_birth}|${phoneKey(d.guardian_phone)}`);
export const feeKey = (d: FeeData) => `fee:${d.class_key}|${nameKey(d.fee_name)}|${d.frequency}`;
export const balanceKey = (d: BalanceData) => `bal:${d.admission_no.toUpperCase()}`;

/** Row numbers that share a key, by key. */
export function duplicates(rows: { key: string; row: string }[]) {
  const seen = new Map<string, string[]>();
  for (const r of rows) if (r.key) seen.set(r.key, [...(seen.get(r.key) ?? []), r.row]);
  return new Map([...seen].filter(([, list]) => list.length > 1));
}
