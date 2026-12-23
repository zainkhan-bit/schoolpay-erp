/** Pure rules of the month-end fee close: which figures there are, which date drives each, and what stops a month from being closed. */

/** One entry behind a figure. `s` is the student, `inv` the invoice or receipt to open, `m` splits receipts by how they were paid. Amounts are rupees. */
export type Row = { k: LineKey; d: string; a: number; ref: string; s?: number; inv?: string; m?: string; note?: string };

export const RECEIVABLE = {
  opening: ["Owed at the start of the month", "All invoices, with everything dated before the 1st"],
  brought: ["Balances brought from before SchoolPay", "Cutover date of the import"],
  fees: ["New fees billed", "Day the invoice was issued"],
  discounts: ["Concessions on new fees", "Day the invoice was issued"],
  late_fees: ["Late fees added", "Day the late fee was added"],
  adjustments: ["Corrections", "Day the correction was made"],
  collections: ["Collected", "Day the receipt was issued"],
  refunds: ["Refunds paid back, owed again", "Day the refund was booked"],
  reversals: ["Receipts reversed, owed again", "Day of the reversal"],
  closing: ["Owed at the end of the month", "Everything dated up to the last day"],
} as const;
export const MONEY = {
  received_cash: ["Received in cash", "Day the receipt was issued"],
  received_bank: ["Received by bank transfer, cheque or card", "Day the receipt was issued"],
  received_online: ["Received online", "Day the payment was confirmed"],
  held_in: ["Online money above the balance, held", "Day the payment was confirmed"],
  held_out: ["Held money used for other invoices", "Day it was used"],
  money_refunded: ["Refunded to families", "Day the refund was booked"],
  money_reversed: ["Taken back by reversals", "Day of the reversal"],
} as const;
export const SETTLEMENT = {
  gateway_in: ["Paid by families through gateways", "Day the payment was confirmed"],
  settled: ["Settled by gateways", "Settlement date from the provider’s report"],
  settled_before: ["of which paid by families in earlier months", "Settlement date"],
  gateway_fees: ["Gateway fees taken", "Settlement date"],
  gateway_net: ["Reached the school’s bank", "Settlement date"],
  unsettled: ["Still with gateways at the end of the month", "Confirmed by the last day, settled later or not yet"],
  arrived_earlier: ["Transfers in the bank before they were posted", "Arrived by the last day, receipt issued later"],
} as const;
export type LineKey = keyof typeof RECEIVABLE | keyof typeof MONEY | keyof typeof SETTLEMENT;
export const LINES = { ...RECEIVABLE, ...MONEY, ...SETTLEMENT } as Record<LineKey, readonly [string, string]>;
export const isLine = (k: string): k is LineKey => Object.hasOwn(LINES, k);

export type Figure = { amount: number; count: number };
export type Figures = Record<LineKey, Figure> & { overdue: Figure };
const paisa = (n: number) => Math.round(n * 100);

/** Every figure is the sum of its rows, so a total and its list can never disagree. */
export function figuresOf(rows: Row[], overdue: Figure): Figures {
  const sums = new Map<LineKey, { p: number; n: number }>();
  for (const r of rows) { const t = sums.get(r.k) ?? { p: 0, n: 0 }; t.p += paisa(r.a); t.n++; sums.set(r.k, t); }
  return { ...Object.fromEntries((Object.keys(LINES) as LineKey[]).map((k) => [k, { amount: (sums.get(k)?.p ?? 0) / 100, count: sums.get(k)?.n ?? 0 }])), overdue } as Figures;
}

/** Start plus everything that happened must be the end. */
export function rollForward(f: Figures) {
  const moves = (Object.keys(RECEIVABLE) as (keyof typeof RECEIVABLE)[]).filter((k) => k !== "opening" && k !== "closing").reduce((s, k) => s + paisa(f[k].amount), 0);
  return { expected: (paisa(f.opening.amount) + moves) / 100, agrees: paisa(f.opening.amount) + moves === paisa(f.closing.amount) };
}
export const netReceived = (f: Figures) => (Object.keys(MONEY) as (keyof typeof MONEY)[]).reduce((s, k) => s + paisa(f[k].amount), 0) / 100;

/** What may be open at the end of a month. "block": the books may be wrong and staff can settle it now. "carry": it waits for someone else or for time, so it needs a reason and stays on the list. */
export const ISSUES = {
  ledger: ["block", "Invoices that don’t agree with their entries", "The balance of these invoices is not the sum of what was billed, corrected and paid. Contact SchoolPay support."],
  cash_book: ["block", "Receipts missing from the cash book", "Each receipt needs a cash book entry of the same amount. Contact SchoolPay support."],
  confirmed: ["block", "Confirmed money that is not posted", "The provider or bank confirmed money that differs from what was expected. Post it or close it under Exceptions."],
  disputed: ["block", "Posted payments that were taken back or are disputed", "Reverse the receipt or close the exception."],
  refund_unknown: ["block", "Refunds without a clear answer", "The provider may already have sent this money. Check its portal and record the result."],
  transfers: ["carry", "Transfers waiting to be verified", "Families say they sent this money by the end of the month. Verify what you can. A transfer verified later gets a receipt with that day’s date."],
  attempts: ["carry", "Online payments without a final answer", "If one is confirmed later, its receipt is dated on that day and belongs to that month."],
  held: ["carry", "Money held above the balance", "Use it for another invoice or refund it."],
  unmatched: ["carry", "Settlement lines that match no payment", "Usually money of another business on the same merchant account. Ask the provider."],
  not_ours: ["carry", "Reports that don’t belong to a payment here", "The merchant, currency or reference was different."],
  refunds_open: ["carry", "Refunds that are not finished", "They are booked on the day they are paid."],
  unreconciled: ["carry", "Bank and online receipts not matched to a statement", "Import the bank statement or the provider’s settlement report."],
} as const;
export type IssueKey = keyof typeof ISSUES;
export type IssueItem = { ref: string; a: number | null; d: string; note: string; href: string };
export type Issue = { key: IssueKey; count: number; amount: number; items: IssueItem[] };
export const blocks = (i: Issue) => ISSUES[i.key][0] === "block";

export const EXCEPTION_ISSUE: Record<string, IssueKey> = {
  amount_mismatch: "confirmed", amount_unconfirmed: "confirmed", duplicate_reference: "confirmed", dispute: "disputed", provider_refund: "disputed", provider_reversal: "disputed",
  excess: "held", unmatched: "unmatched", no_answer: "attempts", merchant_mismatch: "not_ours", currency_mismatch: "not_ours", reference_mismatch: "not_ours",
};

export const MONTH_STATUS: Record<string, { label: string; tone: "gray" | "blue" | "amber" | "mint" }> = { open: { label: "Not started", tone: "gray" }, running: { label: "Running now", tone: "blue" }, draft: { label: "Draft", tone: "amber" }, ready: { label: "Ready for review", tone: "blue" }, closed: { label: "Approved and closed", tone: "mint" } };
export const isMonth = (s: unknown): s is string => typeof s === "string" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(s);
export const addMonths = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number), d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7); };
export const lastDay = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
export const monthLabel = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** Why a month can't be sent for review now, or null. Months are closed one after the other, so one month's end is the next one's start. */
export function notYet(month: string, today: string, months: { month: string; status: string }[]): string | null {
  if (lastDay(month) >= today) return `${monthLabel(month)} is not over yet. You can look at the figures now and send them for review from ${addMonths(month, 1)}-01.`;
  const closed = months.filter((m) => m.status === "closed").map((m) => m.month).sort(), last = closed.at(-1);
  if (last && month <= last) return null;
  if (last && month !== addMonths(last, 1)) return `Close ${monthLabel(addMonths(last, 1))} first.`;
  return null;
}

/** Changes between two sets of figures, for "approved" against "today" and one version against the next. */
export function changed(a: Figures, b: Figures) {
  return ([...Object.keys(LINES), "overdue"] as (LineKey | "overdue")[]).filter((k) => paisa(a[k]?.amount ?? 0) !== paisa(b[k]?.amount ?? 0)).map((k) => ({ key: k, label: k === "overdue" ? "Overdue at the end of the month" : LINES[k][0], before: a[k]?.amount ?? 0, after: b[k]?.amount ?? 0 }));
}
