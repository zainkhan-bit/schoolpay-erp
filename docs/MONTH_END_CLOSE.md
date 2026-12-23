# Month-end fee close

**Month-end close** in the menu shows each fee month. Accountants prepare it, the school administrator approves it.

## Steps

1. **Draft.** Open the month. The figures come from the books as they are now. Choose any line to see its invoices, receipts, refunds or settlements.
2. **Settle or explain.** Issues marked *Must be settled* stop the close. Issues marked *Can be carried forward* need a written reason.
3. **Send for review.** Possible from the first day of the next month. Months are closed one after the other.
4. **Approve and close**, or **Return** with a reason. The person who prepared the month can't approve it, unless the school has no other active accountant or administrator. If anything in the books changed after step 3, approving is refused and the month has to be sent again.

An approved month is saved as version 1 with every entry behind it, who prepared and approved it, and when. **Export to Excel** gives the summary, all entries, the open issues with their reasons, and the history. A draft export says DRAFT.

## Which date counts

Days and months follow the school's time zone (Settings, Localization), not the server's.

| Figure | Date |
| --- | --- |
| New fees, concessions on them | Day the invoice was issued, not the month in its name |
| Balances brought from before SchoolPay | Cutover date of the import |
| Late fees | Day the late fee was added |
| Corrections | Date of the correction |
| Collected | Day the receipt was issued. For online payments, the day the payment was confirmed |
| Refunds, reversals | Day they were booked |
| Settled by gateways, gateway fees | Settlement date in the provider's report |

Owed at the start, plus brought forward, new fees, concessions, late fees, corrections, collected, refunds and reversals, is what is owed at the end. The page checks this, and checks each invoice against its entries.

Gateway fees reduce what reaches the bank, not what the family paid. They are shown apart and not booked as an expense automatically.

## What stops a close

| Must be settled | Can be carried forward with a reason |
| --- | --- |
| Invoices that don't agree with their entries | Transfers waiting to be verified |
| Receipts missing from the cash book | Online payments without a final answer |
| Confirmed money that is not posted (other amount, reference used twice) | Money held above the balance |
| Posted payments that were disputed or taken back | Settlement lines that match no payment, reports for another merchant |
| Refunds without a clear answer from the provider | Refunds that are not finished |
| | Bank and online receipts not matched to a statement |

Only what was raised by the last day of the month counts.

## After the close

- Nothing can be dated in a closed month or before it. The database refuses it, whichever screen or job tries.
- A payment that is confirmed late gets a receipt with that day's date and belongs to that month.
- **Correct this invoice**, on the invoice page, gives a discount, cancels a late fee, adds a charge or cancels an unpaid invoice, with a date and a reason. It needs the refund permission. Date it today: the closed month stays as it is.
- **Reopen** is for a correction that really belongs in the closed month. Only an administrator can do it, only for the latest closed month, with a reason. The approved version stays, and the next approval becomes version 2 with the differences shown.
- If the books give other figures for a closed month later, for example because a transfer that had already arrived was verified, the page says which and keeps the approved figures.

## Assumptions to confirm with the school

- The administrator role stands for the principal. There is no separate principal login.
- The first month a school closes can be any month that has ended. Everything before it is closed with it.

Tables: `fee_months`, `fee_month_versions`, `fee_month_events` (both append-only for the app), `invoice_adjustments`. The movements come from the SQL function `fee_movements`. Code: `src/lib/month-close-core.ts` (rules), `src/lib/month-close.ts`. Tests: `src/lib/month-close-core.test.ts`, `e2e/month-end.spec.ts`.
