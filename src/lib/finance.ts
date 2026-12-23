import "server-only";
import { sql } from "./db";
import { applyReport, type ExceptionKind } from "./online-payments";
import { getSetting } from "./settings";

/**
 * Late fees: once an invoice is unpaid `lateFeeGraceDays` after its due date, the school's flat late fee is added
 * as a fine, exactly once per invoice (fine_applied_at). Runs from "Mark overdue" and the daily job.
 */
export async function applyLateFees(schoolId: number) {
  const fees = await getSetting(schoolId, "fees");
  await sql`update invoices set status = 'overdue' where school_id = ${schoolId} and status in ('unpaid','partial') and due_on < school_today(${schoolId})`;
  if (!(fees.lateFee > 0)) return 0;
  const r = await sql`
    update invoices set fine = fine + ${fees.lateFee}, fine_applied_at = now()
    where school_id = ${schoolId} and status = 'overdue' and fine_applied_at is null
      and due_on + ${fees.lateFeeGraceDays}::int < school_today(${schoolId}) and amount - discount + fine - paid > 0
    returning id`;
  return r.count;
}

export type SettleResult =
  | { ok: true; receipt: string; replay: boolean }
  | { ok: false; reason: "missing" | "closed" | "nothing_due" | ExceptionKind };

/**
 * Settles an attempt from SchoolPay's own signed webhook (a relay or a provider without an adapter).
 * `amount` comes from the verified event and must match the attempt exactly; anything else waits in reconciliation.
 */
export async function settleIntent(intentId: string, event: { providerRef: string; amount: number }): Promise<SettleResult> {
  const r = await applyReport(intentId, { state: "paid", code: "", message: "Signed webhook", providerRef: event.providerRef, amountMinor: Math.round(event.amount * 100), currency: "PKR" }, "webhook");
  if (r.receipt) return { ok: true, receipt: r.receipt, replay: Boolean(r.replay) };
  return { ok: false, reason: r.reason === "excess" ? "nothing_due" : r.reason ?? "closed" };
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
