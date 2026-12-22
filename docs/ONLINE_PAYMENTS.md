# Online fee payments: setup guide

Families pay on **JazzCash's hosted page**. School Pay creates the order, JazzCash takes the card or wallet details, and
School Pay's server asks JazzCash whether the money arrived before it posts anything.

## Why JazzCash

| Need | JazzCash |
| --- | --- |
| Pakistani merchants, PKR | Payment gateway for Pakistani businesses; amounts and settlement in PKR |
| Hosted checkout | "Page redirection": card and wallet details are entered on JazzCash's site |
| Server-side confirmation | Signed IPN (server to server) and a status inquiry API |
| Sandbox | `sandbox.jazzcash.com.pk`, with self sign-up for test credentials |
| Refunds | API for card and wallet payments when the merchant account has an MPIN |

The project already targeted JazzCash and Easypaisa. Easypaisa stays available as a second provider (mobile account prompt,
no hosted page, refunds in its portal). Stripe does not open accounts for Pakistani businesses, so its entry only works with the demo.

**Checked, and not checked.** The hash code reproduces the example in JazzCash's integration guide. The full flow is
tested against `scripts/jazzcash-simulator.mjs`, a local stand-in written from the published rules. It has **not yet run
against JazzCash's own sandbox**, because that needs credentials. JazzCash runs two platforms with different addresses; the
onboarding e-mail says which one an account is on (`platform` below). Compare the addresses in `src/lib/gateways/jazzcash.ts`
with that e-mail before the first sandbox payment.

## How a payment travels

1. **Pay online** (`/parent/fees/pay/<invoice>` or `/student/fees/pay/<invoice>`): the server reads the invoice, checks the family, status and amount, and
   creates a `payment_intents` row with a unique reference. One open attempt per invoice is enforced by the database.
2. The browser posts a signed form to JazzCash. Attempts last 30 minutes.
3. JazzCash reports back in two ways, in any order: the browser return and the IPN. Both only make the server run a **status inquiry**.
   A scheduled check covers families who close the browser and notifications that get lost.
4. `applyReport()` in `src/lib/online-payments.ts` matches merchant account, reference, currency and amount, then posts the
   payment, invoice balance, cash book entry, receipt and alerts in one transaction. Anything that doesn't match goes to **Reconciliation → Exceptions**.

A payment attempt (what the family tried) and a payment (the accounting record) are separate rows. `payments.online_key` is unique,
so one confirmed attempt can't be posted twice.

## Payment methods

Only the channels listed in the school's `methods` are offered: `MWALLET` (JazzCash wallet), `MPAY` (debit or credit card), `RAASTQR` (Raast QR).
List exactly what the merchant agreement includes. Cash vouchers (OTC) are not offered: they stay unpaid for days and would block the invoice.

## Environment variables

Set these where the server runs (Vercel: Project → Settings → Environment Variables). Never put them in the repository, a chat or a School Pay form.

| Variable | Sandbox | Production |
| --- | --- | --- |
| `PAYMENT_WALLET_MERCHANTS` | JSON below with `"sandbox": true` | JSON with `"sandbox": false` |
| `PAYMENTS_SANDBOX` | `1`, only with a test database | unset |
| `PAYMENTS_LIVE` | unset | `1` |
| `PAYMENTS_DEMO` | `0` | `0` |
| `APP_URL` | `https://<test site>` | `https://<live site>` |
| `CRON_SECRET` | any long random text | any long random text |

```json
{ "12": { "JazzCash": {
  "sandbox": true, "merchant": "MC00000", "password": "…", "salt": "…",
  "mpin": "…", "methods": ["MWALLET", "MPAY"], "platform": "current"
} } }
```

* The key (`"12"`) is the school's ID. It is shown on **Accounts → Payment gateways**. Each school has its own account, so money can't reach another school.
* `salt` is JazzCash's "Integrity Salt" (or "Hash Key"). `mpin` is optional; without it refunds are made in JazzCash's portal and confirmed in School Pay.
* `platform` is `current` (payment orchestrator, the default) or `classic` (`payments.jazzcash.com.pk`).
* Easypaisa: `"Easypaisa": { "sandbox", "username", "password", "store", "account" }`.
* Redeploy after changing a variable.

## Addresses to register with JazzCash

Both are shown, ready to copy, on **Payment gateways → JazzCash**. They must be HTTPS and must match exactly.

* Return URL: `https://<site>/api/payments/return/jazzcash/<school ID>`
* IPN URL: `https://<site>/api/payments/ipn/jazzcash/<school ID>`

## Sandbox, step by step

1. Sign up on `https://sandbox.jazzcash.com.pk` and copy the merchant ID, password and integrity salt.
2. Use a separate deployment with its own database. Run `npm run db:migrate`, then set the sandbox variables.
3. Enter the two addresses above in the sandbox portal.
4. As school administrator, open **Payment gateways → JazzCash**, press **Test connection**, tick **Offer this provider** and save.
5. Pay a test invoice as a parent. JazzCash's guide lists test wallets and cards (wallet `03123456789` with CNIC digits `345678` at the time of writing).

### Without credentials, on one machine

```bash
npm run payments:simulator -- --env 1 >> .env.local   # settings for school 1
npm run payments:simulator                            # terminal 1
npm run dev                                           # terminal 2
```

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
- [ ] The agreement lists the channels in `methods`, and the refund API if `mpin` is set
- [ ] Production merchant ID, password, salt and MPIN are in the server's variables
- [ ] The site runs on HTTPS and `APP_URL` is that address
- [ ] Return and IPN URLs are registered in the **production** portal
- [ ] Migration 0037 has run on the live database
- [ ] `PAYMENTS_LIVE=1`, `PAYMENTS_SANDBOX` removed, redeployed, **Test connection** passed
- [ ] `/api/cron/payments` is called every 5 to 10 minutes (see below)
- [ ] One real payment of a small amount was made, seen in JazzCash's portal and refunded

**Scheduled check.** `GET /api/cron/payments` with `Authorization: Bearer $CRON_SECRET` rechecks open attempts. Vercel's free plan runs cron jobs only
once a day (the daily `/api/cron/notifications` includes this check), so use an external scheduler or a paid plan. Between runs,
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
| Change gateway settings and part-payment rules | School administrator |
| Recheck, resolve exceptions, request and approve refunds | Administrator, or accountant with "Refund or reverse payments". An accountant can't approve their own request |

## When something looks wrong

| Sign | Look at |
| --- | --- |
| "Setup problem" on the gateway page | It names the missing or wrong setting |
| Payments stay pending | **Payment attempts** shows JazzCash's last answer and the next check. Check the IPN URL and the scheduled check |
| "A notification with a wrong signature was refused" | The salt on the server and in the portal differ, or someone is sending forged calls |
| Browser stays on "Taking you to JazzCash" | The hosted page's address must be in `PAYMENT_PAGES` in `next.config.ts` |

Callbacks are stored in `payment_webhook_events` without passwords, hashes or MPINs, and with phone, CNIC and card numbers masked.
