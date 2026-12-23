import "server-only";
import { sql } from "./db";

export type AiPolicy = { enabled: boolean; allowStudentData: boolean; allowFinanceData: boolean; allowedRoles: string[]; retentionDays: number; approvalRequired: boolean; dataAccess?: string };
export type Localization = { languages: string[]; default: string; alternate: string; direction: "auto" | "ltr" | "rtl"; timezone: string; currency: string; dateFormat: string; numberFormat: string; rtlForUrdu: boolean };
export type Security = { mfaRequiredRoles: string[]; sessionTimeoutMinutes: number; passwordMinLength: number; ipAllowlist: string[]; retentionYears: number; automaticRetention: boolean; schoolName?: string };

export const DEFAULTS = {
  ai: { enabled: true, allowStudentData: false, allowFinanceData: true, allowedRoles: ["school_admin"], retentionDays: 30, approvalRequired: true } as AiPolicy,
  localization: { languages: ["en", "ur"], default: "en", alternate: "ur", direction: "auto", timezone: "Asia/Karachi", currency: "PKR", dateFormat: "DD MMM YYYY", numberFormat: "1,234,567.89", rtlForUrdu: true } as Localization,
  notifications: { email: true, whatsapp: true } as { email: boolean; whatsapp: boolean },
  /** Late fee added once per invoice when unpaid lateFeeGraceDays after the due date (0 = off). */
  fees: { lateFee: 0, lateFeeGraceDays: 0, onlinePartial: true, onlineMinimum: 500, paymentInstructions: "" } as {
    lateFee: number; lateFeeGraceDays: number;
    /** Whether families may pay part of an invoice online, and the least they may pay at once. */
    onlinePartial: boolean; onlineMinimum: number;
    /** Printed on fee vouchers and shown when no payment method is available. */
    paymentInstructions: string;
  },
  /** Taken from every salary besides unpaid absences. 0 until the school sets it: tax and EOBI depend on the person and the year. */
  payroll: { deductionPercent: 0, deductionLabel: "Income tax & EOBI", absenceDeduction: true } as { deductionPercent: number; deductionLabel: string; absenceDeduction: boolean },
  /** What an accountant may approve alone. Anything above needs the school admin (or, for an expense, another person). 0 = always. */
  approvals: { expenseSelfLimit: 50_000, concessionSelfPercent: 25 } as { expenseSelfLimit: number; concessionSelfPercent: number },
  library: { finePerDay: 20, studentLimit: 3, staffLimit: 8, loanDays: 14 } as { finePerDay: number; studentLimit: number; staffLimit: number; loanDays: number },
  identity: { admissionFormat: "ADM-{SEQ}" } as { admissionFormat: string },
  security: { mfaRequiredRoles: ["school_admin"], sessionTimeoutMinutes: 30, passwordMinLength: 10, ipAllowlist: [], retentionYears: 7, automaticRetention: false } as Security,
};

export async function getSetting<K extends keyof typeof DEFAULTS>(schoolId: number, key: K): Promise<(typeof DEFAULTS)[K]> {
  const [row] = await sql<{ value: Record<string, unknown> }[]>`select value from school_settings where school_id = ${schoolId} and key = ${key}`;
  return { ...DEFAULTS[key], ...(row?.value ?? {}) } as (typeof DEFAULTS)[K];
}

export async function saveSetting(schoolId: number, key: string, value: object) {
  await sql`insert into school_settings (school_id, key, value) values (${schoolId}, ${key}, ${sql.json(value as never)})
    on conflict (school_id, key) do update set value = excluded.value, updated_at = now()`;
}
