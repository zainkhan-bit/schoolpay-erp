import "server-only";
import type { SessionUser } from "./auth";
import { sql } from "./db";
import { demoCheckoutEnabled } from "./fees-core";
import { gatewayFor, REAL_PROVIDERS, type PaymentGateway } from "./gateways";
import { demoGateway } from "./gateways/demo";

/** Checkout belongs to the student's own family: the linked guardian or the student. */
export const FAMILY = ["parent", "student"] as const;
export const feesPath = (user: Pick<SessionUser, "role">) => (user.role === "student" ? "/student/fees" : "/parent/fees");

export type CheckoutOption = { value: string; label: string; gateway: PaymentGateway; method: string };

/**
 * What a family can pay with at this school. A channel is offered only when the school switched the provider on, its last
 * connection test passed with the account now on the server, and the merchant agreement on the server lists that channel. Schools without any merchant
 * account get the demo page, where demo checkout is allowed.
 */
export async function checkoutOptions(schoolId: number): Promise<{ demo: boolean; options: CheckoutOption[] }> {
  const rows = await sql<{ provider: string; mode: string; merchant_id: string }[]>`select provider, mode, merchant_id from payment_gateways where school_id = ${schoolId} and enabled and status = 'connected' order by id`;
  const real = rows.flatMap((r) => {
    const { gateway } = gatewayFor(schoolId, r.provider);
    return gateway ? [{ gateway, matches: (r.mode === "live") === (gateway.mode === "live") && r.merchant_id === gateway.merchant }] : [];
  });
  if (real.length) {
    return {
      demo: false,
      options: real.filter((r) => r.matches).flatMap(({ gateway }) => gateway.methods.map((m) => ({ value: `${gateway.provider}|${m.code}`, label: m.label, gateway, method: m.code }))),
    };
  }
  // A school with a merchant account on the server never falls back to pretend payments, even before its test has passed.
  if (!demoCheckoutEnabled() || REAL_PROVIDERS.some((p) => gatewayFor(schoolId, p).gateway)) return { demo: false, options: [] };
  return { demo: true, options: rows.map((r) => ({ value: r.provider, label: r.provider, gateway: demoGateway(r.provider), method: "" })) };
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
  provider_message: string; receipt_no: string | null; receipt_amount: number | null; invoice_no: string; school: string;
};
/** One checkout this person started. */
export async function payerAttempt(user: SessionUser & { schoolId: number }, invoiceNo: string, id: string) {
  const [a] = await sql<PayerAttempt[]>`
    select p.id, p.amount, p.gateway, p.mode, p.method, p.status, coalesce(p.reference, upper(right(p.id, 8))) as reference, p.created_at::text,
      now() > coalesce(p.expires_at, p.created_at + interval '30 minutes') as expired, p.sent_at is not null as sent, p.provider_message, pay.receipt_no, pay.amount as receipt_amount, i.invoice_no, sc.name as school
    from payment_intents p join invoices i on i.id = p.invoice_id join schools sc on sc.id = p.school_id left join payments pay on pay.id = p.payment_id
    where p.id = ${id} and p.created_by = ${user.id} and p.school_id = ${user.schoolId} and i.invoice_no = ${invoiceNo}`;
  return a ?? null;
}
