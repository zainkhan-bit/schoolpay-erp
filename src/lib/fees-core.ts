/** Pure fee arithmetic shared by the payment actions and covered by unit tests. */

export type OpenInvoice = { id: number; balance: number };

/** Outstanding balance of an invoice: billed amount less concession plus any late fine, less what is already paid. */
export const invoiceBalance = (i: { amount: number; discount: number; fine: number; paid: number }) =>
  Math.max(0, Math.round((i.amount - i.discount + i.fine - i.paid) * 100) / 100);

/** Concession in rupees, rounded to the nearest rupee like the monthly invoice run. */
export const concession = (amount: number, percent: number) => Math.round((amount * Math.min(100, Math.max(0, percent))) / 100);

/**
 * Splits a counter payment over a student's open invoices, oldest first.
 * Returns the amount applied to each invoice, or an error when there is nothing due or the amount is too large.
 */
export function allocatePayment(open: OpenInvoice[], amount: number): { error: string } | { lines: { id: number; apply: number; settles: boolean }[] } {
  const due = open.reduce((s, i) => s + Number(i.balance), 0);
  if (due <= 0) return { error: "This student has no outstanding balance." };
  if (amount <= 0) return { error: "Enter an amount above zero." };
  if (amount > due + 0.001) return { error: `The amount is more than the balance of PKR ${due.toLocaleString()}.` };
  const lines: { id: number; apply: number; settles: boolean }[] = [];
  let remaining = amount;
  for (const inv of open) {
    if (remaining <= 0) break;
    const apply = Math.min(remaining, Number(inv.balance));
    if (apply <= 0) continue;
    lines.push({ id: inv.id, apply, settles: apply >= Number(inv.balance) });
    remaining = Math.round((remaining - apply) * 100) / 100;
  }
  return { lines };
}

/** Status an invoice moves to after `paid` changes. */
export function invoiceStatus(total: number, paid: number, dueOn: string, today: string): "paid" | "partial" | "overdue" | "unpaid" {
  if (paid >= total) return "paid";
  if (paid > 0) return "partial";
  return dueOn < today ? "overdue" : "unpaid";
}

export const OPEN_INVOICE_STATUSES = ["unpaid", "partial", "overdue"] as const;

export function payableInvoice(invoice: { status: string; balance: number }) {
  return invoice.balance > 0 && OPEN_INVOICE_STATUSES.some((status) => status === invoice.status);
}

/** Amounts a family may pay online for a balance: the whole of it, or any part from the school's minimum upwards. */
export function payableRange(balance: number, rules: { onlinePartial: boolean; onlineMinimum: number }) {
  return { min: rules.onlinePartial ? Math.min(Math.max(1, rules.onlineMinimum), balance) : balance, max: balance };
}

export function displayInvoiceStatus(invoice: { status: string; balance: number; due_on: string }, schoolDate: string) {
  return payableInvoice(invoice) && invoice.due_on < schoolDate ? "overdue" : invoice.status;
}

export function demoCheckoutEnabled() {
  return process.env.PAYMENTS_LIVE !== "1"
    && (process.env.PAYMENTS_DEMO === "1" || (process.env.NODE_ENV !== "production" && process.env.PAYMENTS_DEMO !== "0"));
}
