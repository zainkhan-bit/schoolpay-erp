# Subscriptions, scheduled jobs and payment tracing

Two kinds of invoice exist and never mix:

| | Who owes whom | Table | Screens |
| --- | --- | --- | --- |
| Subscription invoice (`SP-INV-…`) | A school owes SchoolPay | `platform_invoices` | `/admin/billing`, `/platform/billing` |
| Fee invoice (`INV-…`) | A family owes its school | `invoices` | Accounts office, family portal |

## Subscription invoices

An invoice fixes the plan, plan name, price, cycle, months and service period when it is made. A later price change doesn't alter it.

**Renewal.** The daily job issues one renewal, 7 days before the trial or paid period ends, due on the last paid day. It is always for the plan the school has now, at that plan's current price. The service period starts the day after the last paid day. The database allows one unpaid renewal per school and start day, so two runs at once can't issue two.

**A plan change is waiting.** A request has its own invoice. The renewal still covers the current plan, and the school pays whichever it wants:

- The change is paid: the new plan starts and an unpaid renewal is cancelled ("Replaced by the plan change").
- The renewal is paid: the current plan goes on and the request keeps waiting.
- The platform cancels the request: the wait ends. Cancelling a renewal does not cancel a request.

**Recording a payment.** A platform administrator enters the settlement reference after checking the bank. The payment is applied once. A reference that already settled another invoice is refused.

| Paid | The new period starts |
| --- | --- |
| In time, or within the plan's grace days | The day after the last paid day. No free days, none lost. |
| After the grace days (school was read-only) | The day of payment |

**Lifecycle.** trial or active → past due (the period ended or a renewal is overdue; everything still works) → expired after the grace days (read-only, nothing is deleted) → active when an invoice is paid. An unpaid plan change never makes a school past due. If a platform administrator changes the plan or extends the licence by hand, an unpaid renewal is cancelled and the daily job issues a correct one. Dates in this section use the database server's calendar (UTC).

## Scheduled jobs

| Job | Address | How often | Late after |
| --- | --- | --- | --- |
| Payment rechecks | `/api/cron/payments` | every 5 minutes | 30 minutes |
| Messages, scheduled reports | `/api/cron/notifications` | every 5 minutes, at least daily | 26 hours |
| Subscriptions, late fees | `/api/cron/subscriptions` | daily | 26 hours |

`src/lib/cron-auth.ts` decides who may start them. Every run is recorded in `job_runs` for 30 days, with who started it (`by`: `database`, `github`, or `secret` for Vercel and any other scheduler with `CRON_SECRET`).

**Schedulers.** One is the main one, the others are spares. Overlapping runs are safe: a payment attempt, a message and a renewal invoice are each claimed once in the database (`e2e/multi-instance.spec.ts` starts every job four times at once).

1. **Main: `scripts/supabase-scheduler.sql`**, inside the database (pg_cron and pg_net): payments and messages every 5 minutes, subscriptions at 01:10 in Pakistan. Run it once in the SQL editor after migration 0051. It makes its own key, so there is no secret to copy.
2. **Spare: `vercel.json`**, once a day, the most the free plan allows. Uses `CRON_SECRET` from Vercel's settings.
3. **Spare: `.github/workflows/scheduled-jobs.yml`**, often hours late. Needs no secret. *Actions, Scheduled jobs, Run workflow* starts the jobs by hand.

**Monitoring.** `/api/health` answers `"jobs": "ok"` or `"late"`. The monitor names the job (docs/MONITORING.md). `/platform/audit` shows the last good run of each job. Accountants see a notice on Reconciliation when a payment waits for a check that should have run 30 minutes ago.

An attempt is asked about after 1, 2, 5, 15 and 60 minutes, 6 hours and then daily, nine times. If the provider still gave no final answer, the exception **No final answer from the provider** asks a person to look in the provider's portal. A later answer closes it.

## Tracing a payment

**Reconciliation → Trace a payment** takes any of: receipt number, payment reference (`SP…`, printed on the receipt and shown to the family), the provider's reference, a transfer reference, or an invoice number. It shows the checkout, messages from the provider, checks, confirmation, receipt, cash book entry, refund and settlement in order, each with its time.

## Provider validation

The checkout, late confirmation, reconciliation and refund paths are tested against the simulator only. **Validation against the official JazzCash and Easypaisa sandboxes is pending**: their servers refuse the build machine, and it needs the school's sandbox credentials and the official guides. The steps are in `docs/ONLINE_PAYMENTS.md`.
