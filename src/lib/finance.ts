import "server-only";
import { sql } from "./db";
import { pkr } from "./format";
import { getSetting } from "./settings";

/**
 * Late fees: once an invoice is unpaid `lateFeeGraceDays` after its due date, the school's flat late fee is added
 * as a fine, exactly once per invoice (fine_applied_at). Runs from "Mark overdue" and the daily job.
 */
export async function applyLateFees(schoolId: number) {
  const fees = await getSetting(schoolId, "fees");
  await sql`update invoices set status = 'overdue' where school_id = ${schoolId} and status in ('unpaid','partial') and due_on < current_date`;
  if (!(fees.lateFee > 0)) return 0;
  const r = await sql`
    update invoices set fine = fine + ${fees.lateFee}, fine_applied_at = now()
    where school_id = ${schoolId} and status = 'overdue' and fine_applied_at is null
      and due_on + ${fees.lateFeeGraceDays}::int < current_date and amount - discount + fine - paid > 0
    returning id`;
  return r.count;
}

export type SettleResult =
  | { ok: true; receipt: string; replay: boolean }
  | { ok: false; reason: "missing" | "closed" | "amount_mismatch" | "nothing_due" };

/**
 * Turn a checkout intent into a payment, atomically and once. The intent row is claimed with a conditional update
 * inside the transaction, so a double click, a browser retry and a provider webhook can never all create payments.
 * `expectAmount` (from a verified webhook) must match the intent amount exactly.
 */
export async function settleIntent(intentId: string, via: "simulator" | "webhook", opts: { providerRef?: string; expectAmount?: number; userId?: number } = {}): Promise<SettleResult> {
  return sql.begin(async (tx) => {
    const [pi] = await tx<{ school_id: number; invoice_id: number; amount: number; gateway: string; status: string; payment_id: number | null; created_by: number | null }[]>`
      select school_id, invoice_id, amount::float, gateway, status, payment_id, created_by from payment_intents where id = ${intentId} for update`;
    if (!pi) return { ok: false, reason: "missing" } as const;
    if (pi.status === "succeeded" && pi.payment_id) {
      const [p] = await tx<{ receipt_no: string }[]>`select receipt_no from payments where id = ${pi.payment_id}`;
      return { ok: true, receipt: p.receipt_no, replay: true } as const;
    }
    if (!["created", "processing"].includes(pi.status)) return { ok: false, reason: "closed" } as const;
    if (opts.expectAmount !== undefined && Math.abs(opts.expectAmount - pi.amount) > 0.005) {
      await tx`update payment_intents set status = 'failed' where id = ${intentId}`;
      return { ok: false, reason: "amount_mismatch" } as const;
    }
    const [inv] = await tx<{ balance: number; student_id: number }[]>`
      select (amount - discount + fine - paid)::float as balance, student_id from invoices where id = ${pi.invoice_id} and school_id = ${pi.school_id} for update`;
    // Never record more than is due (the invoice would be over-paid). If a real gateway collected more because the
    // balance changed meanwhile (e.g. a counter payment), the excess is noted on the receipt for a refund.
    const amount = Math.min(pi.amount, Math.max(inv?.balance ?? 0, 0));
    if (!inv || amount <= 0) {
      await tx`update payment_intents set status = 'failed' where id = ${intentId}`;
      return { ok: false, reason: "nothing_due" } as const;
    }
    const [{ n }] = await tx<{ n: number }[]>`select nextval('receipt_no_seq')::int as n`;
    const receiptNo = `RCPT-${String(n).padStart(6, "0")}`;
    const ref = opts.providerRef ?? `SIM-${intentId.slice(3, 15).toUpperCase()}`;
    const [p] = await tx<{ id: number }[]>`
      insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method, reference, status, gateway, received_by, note)
      values (${pi.school_id}, ${pi.invoice_id}, ${inv.student_id}, ${receiptNo}, ${amount}, 'online', ${ref}, 'completed', ${pi.gateway}, null,
        ${via === "webhook" && amount < pi.amount ? `Gateway collected ${pkr(pi.amount)}; ${pkr(pi.amount - amount)} exceeds the balance and needs a refund.` : ""})
      returning id`;
    await tx`update invoices set paid = paid + ${amount}, status = case when paid + ${amount} >= amount - discount + fine then 'paid' else 'partial' end where id = ${pi.invoice_id}`;
    await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id)
      values (${pi.school_id}, current_date, ${`Online receipt ${receiptNo} (${pi.gateway})`}, 'in', ${amount}, 'bank', 'payment', ${p.id})`;
    await tx`update payment_intents set status = 'succeeded', payment_id = ${p.id}, settled_via = ${via}, provider_ref = coalesce(${opts.providerRef ?? null}, provider_ref) where id = ${intentId}`;
    const notify = opts.userId ?? pi.created_by;
    if (notify) await tx`insert into notifications (user_id, title, body, link, category) values (${notify}, 'Payment received', ${`${pkr(amount)} received. Receipt ${receiptNo}`}, ${`/receipts/${receiptNo}`}, 'fees')`;
    return { ok: true, receipt: receiptNo, replay: false } as const;
  });
}

// ── Gateway webhooks ────────────────────────────────────────────────────
/** Providers that may call the webhook, and the env var holding each one's signing secret. */
export const WEBHOOK_PROVIDERS: Record<string, { gateway: string; secretEnv: string }> = {
  jazzcash: { gateway: "JazzCash", secretEnv: "PAYMENT_WEBHOOK_SECRET_JAZZCASH" },
  easypaisa: { gateway: "Easypaisa", secretEnv: "PAYMENT_WEBHOOK_SECRET_EASYPAISA" },
  stripe: { gateway: "Stripe", secretEnv: "PAYMENT_WEBHOOK_SECRET_STRIPE" },
  bank: { gateway: "1LINK / bank transfer", secretEnv: "PAYMENT_WEBHOOK_SECRET_BANK" },
};

export { signWebhook, verifyWebhookSignature } from "./webhook-signature";
