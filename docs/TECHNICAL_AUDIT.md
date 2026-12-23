# SchoolPay ERP — Technical audit

_Audit date: 2026-12-05. Scope: whole repository at `main` 7f2f13a plus open PR #10 (alerts), traced from UI → server action → SQL._
_Earlier hardening (PR #8: rate limits, lockouts, receipt sequence, CSP headers, IDOR fixes) was re-checked and is not repeated here._

Legend: ☑ fixed in this branch · ☐ open (see roadmap) · P0 critical security/financial · P1 important · P2 performance/maintainability · P3 optional

## P0 — critical

| # | Finding | Status |
| --- | --- | --- |
| P0-1 | **Subscription granted without payment.** `checkoutSubscription` switched the plan, set status `active` and extended `renews_on` as soon as an *open* invoice was created. A school could upgrade or renew forever by clicking checkout. | ☑ Plan/period now change only in `applyPlatformPayment` when the invoice is paid (idempotent, `applied_at`). |
| P0-2 | **Online payment double settlement.** `completeCheckout` checked `payment_intents.status = 'created'` outside the transaction and never re-checked it, so two concurrent submits (double click, back + resubmit) could both create payments. | ☑ `settleIntent()` locks the intent row (`FOR UPDATE`), settles once, replays return the first receipt; unique index on `payment_intents.payment_id`. |
| P0-3 | **No verified gateway confirmation.** With `PAYMENTS_LIVE=1` payments stayed pending forever: there was no webhook. | ☑ `/api/payments/webhook/[provider]`: HMAC-SHA256 + timestamp (5 min), stored once per event id, gateway and exact amount must match the intent. |
| P0-4 | **Counter payment double-submit** recorded the payment twice (allocation was capped by balance but partial amounts doubled). | ☑ One idempotency key per rendered form (`payment_requests`); replays redirect to the first receipt. |
| P0-5 | **Tenant isolation only in application code.** Nothing in the database stopped a payment of school A pointing at an invoice/student of school B. | ☑ Composite foreign keys `(x_id, school_id)` on invoices, payments, refunds, concessions, attendance, students→guardians, payment intents, student leave. ☑ Per-tenant RLS policies for the app role (0039), switched on as described in TENANT_ISOLATION.md. |
| P0-6 | **Financial records editable without trace.** Payment amounts/receipts could be updated in place; no ledger history. | ☑ `payments_immutable` trigger; append-only `finance_events` log written by triggers on invoices, payments and refunds; amount check constraints (no over-payment, no negative values). |

## P1 — important

| # | Finding | Status |
| --- | --- | --- |
| P1-1 | No permanent student identity: only a per-school `ADM-####` that changes on transfer; no enrollment history. | ☑ `learners.uid` (check-digit ID), `enrollment_events` by trigger, transfer-in by ID + DOB, re-admission on the same record. |
| P1-2 | Admission numbers computed as `max()+1` outside a lock in manual add and CSV import → duplicate-key 500s under concurrency; format hard-coded. | ☑ Database counter + configurable format (`next_admission_no`). |
| P1-3 | Sign-in by personal email only; no account issuing for students/parents; reset links could target addresses with no mailbox. | ☑ Sign-in by email / institutional email / student ID; activation links and class slips; reset only to real contact mailboxes. |
| P1-4 | No account suspension for parents/students; `setUserStatus` excluded them. | ☑ `setAccountStatus` (suspend / close / reactivate, with reason, kills sessions). |
| P1-5 | Subscription limits only checked students on plan change; no staff limit; no enforcement on adding students/staff; expiry had no effect except a banner. | ☑ Central limits (`checkLimit`) on add student, CSV import, admission approval, re-admission, add employee, plan changes; grace then read-only enforced in `requireSchoolUser`. |
| P1-6 | No lifecycle automation: trials and periods never expired; renewal invoices manual; overdue never flagged automatically. | ☑ Daily `/api/cron/subscriptions`. |
| P1-7 | Partial refund marked the whole payment `refunded` (and hid the rest from reports); refunds/reversals reset overdue invoices to `unpaid`. | ☑ Fixed status logic. |
| P1-8 | No late-fee mechanism although invoices have a `fine` column. | ☑ School late-fee policy applied once per invoice (`fine_applied_at`). |
| P1-9 | `users.email` unique but case-sensitive; login lower-cases. | ☑ Unique index on `lower(email)`. |
| P1-10 | Platform billing numbered invoices from `max(id)`, inconsistent with checkout numbering. | ☑ Unified numbering in the lifecycle job. |
| P1-11 | Yearly price computed two different ways (×12×0.9 vs ×10). | ☑ `price_yearly` on plans, one `periodPrice()`. |
| P1-12 | Gateway "Test connection" was a simulation. | ☑ JazzCash and Easypaisa are asked with the school's own account; only demo gateways still simulate it. |

## P2 — performance, maintainability, operations

| # | Finding | Status |
| --- | --- | --- |
| P2-1 | No health endpoint for uptime monitoring. | ☑ `/api/health` (DB round trip, no data). |
| P2-2 | Cron secret check duplicated per route. | ☑ `src/lib/cron-auth.ts`. |
| P2-3 | Uploaded admission files are stored as `bytea` in Postgres; no storage quota enforcement. | ☐ Move to Supabase Storage (private bucket, signed URLs); enforce `max_storage_mb`. |
| P2-4 | `getUser` touched sessions once a minute and now also joins the subscription; still one round trip. | ☑ Kept to one query. |
| P2-5 | Server actions are spread over `src/lib/actions` and route folders; naming is consistent enough to leave as is. | — |

## P3 — optional

* Email-domain ownership verification (DNS TXT) for custom institutional domains — schema has `email_domain_verified_at`; check not implemented.
* Mailbox provisioning (Google Workspace / Microsoft 365 APIs) — intentionally not built; identities work without mailboxes.
* Self-service card payments for platform invoices.

## How tenant isolation was checked

1. Static scan of every SQL statement in server actions for statements that use ids from forms without a school filter
   (214 candidates; each was traced — all were preceded by a school-scoped ownership check).
2. Existing `e2e/security.spec.ts`: another school's admin and other roles request Cedar's records by id and must not see them.
3. New `e2e/saas.spec.ts`: the database itself refuses cross-school payment links, payment edits, over-payment and log tampering.
