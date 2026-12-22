import "server-only";
import type { MethodChoice } from "@/components/features/payment-methods";
import type { SessionUser } from "./auth";
import { sql } from "./db";
import type { PaymentGateway } from "./gateways";
import { accountGateway, methodName, schoolAccounts, usableAccounts, type Account, type AccountDetails } from "./payment-accounts";
import { getSetting } from "./settings";

/** Checkout belongs to the student's own family: the linked guardian or the student. */
export const FAMILY = ["parent", "student"] as const;
export const feesPath = (user: Pick<SessionUser, "role">) => (user.role === "student" ? "/student/fees" : "/parent/fees");

/** One line in the family's list of methods: an account, and for automatic checkout one of its channels. */
export type CheckoutOption = { value: string; name: string; note: string; account: Account; channel: string; gateway: PaymentGateway | null };

export function accountOptions(a: Account): CheckoutOption[] {
  const name = methodName(a);
  if (a.kind !== "checkout") return [{ value: `${a.id}|`, name, note: a.kind === "bank" ? a.details.bank ?? "" : "", account: a, channel: a.kind === "bank" ? "bank_transfer" : "wallet_transfer", gateway: null }];
  const { gateway } = accountGateway(a);
  return gateway ? gateway.methods.map((m) => ({ value: `${a.id}|${m.code}`, name, note: a.environment === "demo" ? "" : m.label, account: a, channel: m.code, gateway })) : [];
}

/** The part of an option that may be sent to a page. */
export const methodChoice = (o: CheckoutOption): MethodChoice => ({ value: o.value, name: o.name, note: o.note, kind: o.account.kind, environment: o.account.environment, trouble: o.account.trouble, needsMobile: Boolean(o.gateway?.needsMobile) });

/** What a family can pay with at this school, the default first and then the backups. */
export async function checkoutOptions(schoolId: number): Promise<{ demo: boolean; options: CheckoutOption[] }> {
  const options = (await usableAccounts(schoolId)).flatMap(accountOptions);
  return { demo: options.some((o) => o.account.environment === "demo"), options };
}

/** The school's own words and accounts for paying outside the checkout: vouchers, challans and the "no method available" notice. */
export async function schoolPaymentText(schoolId: number) {
  const [accounts, { paymentInstructions }] = await Promise.all([schoolAccounts(schoolId), getSetting(schoolId, "fees")]);
  const transfers = accounts.filter((a) => a.state === "enabled" && a.kind !== "checkout")
    .map((a) => `${a.kind === "bank" ? a.details.bank : a.provider} ${/^PK/.test(a.details.number ?? "") ? "IBAN" : "account"} ${a.details.number} (${a.details.title})`);
  return { transfers, text: paymentInstructions };
}

export type PayerInvoice = {
  id: number; invoice_no: string; period: string; due_on: string; amount: number; discount: number; fine: number; paid: number; balance: number; status: string; student: string; student_id: number;
};
/** The invoice, only if this signed-in person may pay it. */
export async function payerInvoice(user: SessionUser & { schoolId: number }, invoiceNo: string) {
  const [inv] = await sql<PayerInvoice[]>`
    select i.id, i.invoice_no, i.period, i.due_on::text, i.amount, i.discount, i.fine, i.paid, (i.amount - i.discount + i.fine - i.paid) as balance, i.status, s.full_name as student, s.id as student_id
    from invoices i join students s on s.id = i.student_id and s.school_id = i.school_id left join guardians g on g.id = s.guardian_id
    where i.invoice_no = ${invoiceNo} and i.school_id = ${user.schoolId} and ${user.role === "student" ? sql`s.user_id = ${user.id}` : sql`g.user_id = ${user.id}`}`;
  return inv ?? null;
}

export type PayerAttempt = {
  id: string; amount: number; gateway: string; mode: string; method: string; status: string; reference: string; created_at: string; expired: boolean; sent: boolean;
  provider_message: string; set_aside: boolean; transfer_ref: string | null; account_kind: string | null; account_state: string | null; account_details: AccountDetails | null; receipt_no: string | null; receipt_amount: number | null; invoice_no: string; school: string;
};
/** One checkout this person started. */
export async function payerAttempt(user: SessionUser & { schoolId: number }, invoiceNo: string, id: string) {
  const [a] = await sql<PayerAttempt[]>`
    select p.id, p.amount, p.gateway, p.mode, p.method, p.status, coalesce(p.reference, upper(right(p.id, 8))) as reference, p.created_at::text,
      now() > coalesce(p.expires_at, p.created_at + interval '30 minutes') as expired, p.sent_at is not null as sent, p.provider_message, p.set_aside_at is not null as set_aside, p.transfer_ref, acc.kind as account_kind, acc.state as account_state, case when acc.kind <> 'checkout' then acc.details end as account_details, pay.receipt_no, pay.amount as receipt_amount, i.invoice_no, sc.name as school
    from payment_intents p join invoices i on i.id = p.invoice_id join schools sc on sc.id = p.school_id left join payments pay on pay.id = p.payment_id left join payment_accounts acc on acc.id = p.account_id
    where p.id = ${id} and p.created_by = ${user.id} and p.school_id = ${user.schoolId} and i.invoice_no = ${invoiceNo}`;
  return a ?? null;
}
