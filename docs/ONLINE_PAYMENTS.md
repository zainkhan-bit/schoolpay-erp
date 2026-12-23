# Payment methods and online fee payments

Every school connects its own accounts under **Accounts → Payment gateways** and chooses what families see. Families and money of one
school never touch another school's accounts.

| Method | The school needs | Who confirms the payment |
| --- | --- | --- |
| Bank Transfer | A bank account | An accountant, against the bank record |
| JazzCash or Easypaisa **Wallet Transfer** | A wallet number | An accountant, against the wallet record |
| JazzCash or Easypaisa **Checkout** | A merchant agreement and its credentials | The provider, automatically |

## Set up a method

Only a school administrator (permission "Manage settings") can do this. **Add payment method** starts five steps. **Save draft and finish later**
works at any point, and families see nothing until the last step.

1. **Choose a method.**
2. **Account details.**
   * Bank: bank name, account title, account number or IBAN (its check digits are tested), instructions.
   * Wallet: title, 11-digit number, instructions.
   * JazzCash Checkout: system (sandbox or live), merchant ID, password, integrity salt, channels in your agreement, optional MPIN for refunds.
     Copy the two addresses on the page into JazzCash's portal.
   * Easypaisa Checkout: system, store ID, merchant account number, API username and password.
3. **Verify setup.** For a transfer account, compare it with the school's own record and tick the box. For a checkout, press **Test connection**.
4. **Preview checkout.** Exactly what families will see.
5. **Enable and order.** Make it the default, or add it as a backup.

### Default and backups

The first enabled method is the default and is preselected. The others are backups, in the order of the list: use **Make default**, **Up** and **Down**.
Families may pick any of them. If a provider stops answering, its method moves behind the backups for ten minutes. If its credentials are refused, or the
connection test fails, families don't see it until a test passes. With no method available they see the **School payment instructions** from the same page.
Those instructions and the enabled bank and wallet accounts are also printed on vouchers and challans.

### Verify a test payment

* **Transfer.** Sign in as a parent, open an invoice, choose the transfer, enter any reference and send. As accountant open
  **Reconciliation → Transfers to verify**. The parent sees "Awaiting verification" until you confirm (a receipt is issued) or reject with a reason.
  Do this with a test school or a small real transfer: a confirmed transfer is a real receipt.
* **Checkout.** Set it up with **sandbox** credentials on a test site, pay an invoice as a parent, and find it in **Reconciliation**.
  Sandbox accounts never appear on a live site; there they stay at "Ready in sandbox".

### Change, disable or replace

An account in use is never edited in place. **Edit** prepares a replacement while the current one keeps working. Enabling the replacement archives the old
account. **Disable** stops new payments at once. Payments that already started keep their account, so late confirmations still arrive. Every change is recorded
with the person, time and method, under **Change history** and in the audit log. Credentials are never part of it.

## Verify transfers (accountants)

Needs the permission to collect fees. For each transfer the queue shows the receiving account, invoice, current balance, reference and proof.

1. Find the transfer in the bank or wallet record. A screenshot is not proof.
2. Correct the amount, date or reference if the record says otherwise, tick the box and confirm.

* A reference that was already posted at this school is refused, however it is typed. One submitted twice is marked.
* If the balance changed while the page was open, nothing is posted until you look again.
* If the invoice was paid another way meanwhile, the part above the balance goes to **Exceptions**, where it is used for another invoice or refunded.

## How an automatic payment travels

1. **Pay online** (`/parent/fees/pay/<invoice>` or `/student/fees/pay/<invoice>`): the server reads the invoice, checks the family, status and amount, and
   creates a `payment_intents` row with a unique reference. One open attempt per invoice is enforced by the database.
2. The browser posts a signed form to JazzCash. Attempts last 30 minutes.
3. JazzCash reports back in two ways, in any order: the browser return and the IPN. Both only make the server run a **status inquiry**.
   A scheduled check covers families who close the browser and notifications that get lost.
4. `applyReport()` in `src/lib/online-payments.ts` matches merchant account, reference, currency and amount, then posts the
   payment, invoice balance, cash book entry, receipt and alerts in one transaction. Anything that doesn't match goes to **Reconciliation → Exceptions**.

A payment attempt (what the family tried) and a payment (the accounting record) are separate rows. `payments.online_key` is unique,
so one confirmed attempt can't be posted twice.

## Server settings

Set these where the server runs (Vercel: Project → Settings → Environment Variables), then redeploy.

| Variable | Test site | Live site |
| --- | --- | --- |
| `PAYMENT_SECRETS_KEY` | 64 hex characters from `openssl rand -hex 32` | another one |
| `PAYMENTS_SANDBOX` | `1`, only with a test database | unset |
| `PAYMENTS_LIVE` | unset | `1` when a school may take live checkout payments |
| `PAYMENTS_DEMO` | `0` | `0` |
| `APP_URL` | `https://<test site>` | `https://<live site>` |
| `CRON_SECRET` | any long random text | any long random text |

Merchant credentials are entered in the setup steps, encrypted (AES-256-GCM) with `PAYMENT_SECRETS_KEY` and stored only in that form. Pages show which ones are
saved, never their value. Keep a copy of the key in a password manager: without it the credentials have to be entered again. To change it, move the
old value to `PAYMENT_SECRETS_KEY_OLD`; accounts saved afterwards use the new key. Bank and wallet transfers need none of these settings.

## About the providers

* **JazzCash**: "page redirection" checkout, signed IPN, status inquiry, refund API with an MPIN. Channels offered: `MWALLET` (wallet), `MPAY` (card),
  `RAASTQR`. Cash vouchers (OTC) are not offered: they stay unpaid for days and would block the invoice. JazzCash runs two platforms; its onboarding e-mail says which one an account is on.
* **Easypaisa**: the parent enters a mobile number and approves the payment in the app. School Pay asks Easypaisa's inquiry API for the result, so there are no
  addresses to register. Refunds are made in its portal and recorded here.

**Checked, and not checked.** The JazzCash hash code reproduces the example in JazzCash's integration guide. Both flows are tested against
`scripts/jazzcash-simulator.mjs`, a local stand-in. Neither has **run against the provider's own sandbox yet**, because that needs credentials. The Easypaisa
fields come from secondary sources, since its official guide is given to merchants. Compare `src/lib/gateways/` with the guide you receive before the first sandbox payment.

### Without credentials, on one machine

```bash
npm run payments:simulator -- --env >> .env.local     # once: settings and an encryption key
npm run payments:simulator                            # terminal 1
npm run dev                                           # terminal 2
```

Then set up a sandbox account in **Payment gateways**. The simulator accepts merchant ID `SIM1`, password `sim-pass-1`, salt `sim-salt-1`, MPIN `1234`, and for
Easypaisa a store ID `SIM1000`, account `1000`, username `sim-user-1000`, password `sim-pass-1000` (any number works in place of 1 or 1000).

With no merchant account at all, development keeps the built-in demo page (`PAYMENTS_DEMO`).

## How staff test the whole workflow

| Do | Expect |
| --- | --- |
| Parent pays in full, then part of another invoice | Status page says paid, receipt opens, history and balance are right |
| Parent declines or cancels at JazzCash | Status page says failed or cancelled; **Start a new payment** works |
| Parent pays and closes the browser | Receipt and alert arrive by themselves |
| Accountant opens **Reconciliation** | The payment is listed with provider reference and method; the cash book has one entry |
| Accountant takes cash for an invoice that is open at JazzCash, then the parent pays | Invoice is paid once; the rest is under **Exceptions** as "Paid more than was due" |
| Accountant requests a part refund, a second person approves | JazzCash confirms, balance reopens by that amount, the original receipt stays |
| **Payment attempts → Check with provider** on a pending one | Status is updated from JazzCash |

## Going live

- [ ] JazzCash has approved the school's merchant application (business documents, bank account for settlement, signed agreement)
- [ ] The agreement lists the channels you ticked, and the refund API if an MPIN is entered
- [ ] `PAYMENT_SECRETS_KEY` is set on the server, with a copy kept safe
- [ ] The site runs on HTTPS and `APP_URL` is that address
- [ ] Return and IPN URLs are registered in the **production** portal
- [ ] Migrations 0037 and 0038 have run on the live database
- [ ] `PAYMENTS_LIVE=1`, `PAYMENTS_SANDBOX` removed, redeployed
- [ ] The school administrator set up the **live** account, the connection test passed, and they pressed **Activate live payments**
- [ ] `/api/cron/payments` is called every 5 to 10 minutes (see below)
- [ ] One real payment of a small amount was made, seen in JazzCash's portal and refunded

**Scheduled check.** `GET /api/cron/payments` with `Authorization: Bearer $CRON_SECRET` rechecks open attempts. Vercel's free plan runs cron jobs only
once a day (the daily `/api/cron/notifications` includes this check), so use an external scheduler or a paid plan. Between runs, (scripts/supabase-scheduler.sql, see docs/BILLING_AND_FOLLOW_UP.md)
due attempts are also checked while people use the site.

## Reconciliation, fees and settlement

* **Collection date** is when the family paid. **Settlement date** is when JazzCash paid the school. Filters and exports can use either.
* JazzCash's API reports the settlement date but not its fee. Get both from its settlement report: **Reconciliation → Import bank statement**
  takes a CSV with `reference,amount,fee,settled_on`. The cash book keeps the gross amount; enter the fee as an expense.
* Refunds and disputes: a refund is booked only when JazzCash confirms it, or when staff enter the refund's reference from the portal. If JazzCash
  doesn't answer, School Pay never resends it by itself. A dispute, or a refund made outside School Pay, appears under Exceptions, where
  staff reverse the receipt or keep it, with a reason. Cash-book reversal is blocked for real online payments.

## Who can do what

| Action | Who |
| --- | --- |
| Pay an invoice | The student's linked parent, or the student |
| Change payment methods, their order and part-payment rules | School administrator |
| Activate a live checkout account | School administrator, whatever other permissions the school gave out |
| Confirm or reject transfers | Administrator, or accountant with fee collection |
| Recheck, resolve exceptions, request and approve refunds | Administrator, or accountant with "Refund or reverse payments". An accountant can't approve their own request |

## When something looks wrong

| Sign | Look at |
| --- | --- |
| "Families don't see it" on a method | The reason is next to it: a failed test, or a setting of the server |
| "Credentials can't be stored yet" | `PAYMENT_SECRETS_KEY` is missing or not 64 hex characters |
| Payments stay pending | **Payment attempts** shows JazzCash's last answer and the next check. Check the IPN URL and the scheduled check |
| "A notification with a wrong signature was refused" | The saved salt and the one in the portal differ, or someone is sending forged calls |
| Browser stays on "Taking you to JazzCash" | The hosted page's address must be in `PAYMENT_PAGES` in `next.config.ts` |

Callbacks are stored in `payment_webhook_events` without passwords, hashes or MPINs, and with phone, CNIC and card numbers masked.
