# Production readiness

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection (Supabase transaction pooler `:6543` works; prepared statements are turned off for it) |
| `DB_SCHEMA` | prod: `schoolpay` | Dedicated schema on the shared Supabase project |
| `APP_URL` | recommended | Public base URL used in emailed links (falls back to the Vercel URL / request host) |
| `CRON_SECRET` | yes (prod) | Bearer secret for `/api/cron/notifications` and `/api/cron/subscriptions` (Vercel Cron sends it) |
| `SMTP_HOST` `SMTP_PORT` `SMTP_USER` `SMTP_PASS` `MAIL_FROM` | for email | Sign-in codes, resets, invitations, activation links, alerts. Empty = demo mode |
| `PAYMENTS_LIVE` | for real payments | `1` = live merchant accounts may be used, and the demo checkout is off |
| `PAYMENT_SECRETS_KEY` | for automatic checkout | encrypts the merchant credentials each school enters, see ONLINE_PAYMENTS.md |
| `PAYMENT_WEBHOOK_SECRET_JAZZCASH` / `_EASYPAISA` / `_STRIPE` / `_BANK` | per gateway | HMAC secret for `/api/payments/webhook/<provider>` |
| `WHATSAPP_TOKEN` `WHATSAPP_PHONE_NUMBER_ID` (+ template vars) | for WhatsApp | Meta Cloud API |
| `ANTHROPIC_API_KEY` | optional | AI assistant |
| `SHOW_DEMO_ACCOUNTS` | prod: `false` | Hides the demo-account picker on the login page |
| `DEMO_EMAIL_DOMAINS` | demo only | Domains whose codes/links may be shown on screen when email is not configured |
| `RATE_LIMITS` | never in prod | `off` disables limits for loopback test servers only |
| `MAINTENANCE_MODE` | optional | `1` sends everyone except the platform owner to /maintenance |

Never commit `.env*` files (ignored by `.gitignore`).

## Deploying this branch

1. **Apply the new migrations before merging**, as described in RELEASES_AND_RECOVERY.md. The first time, record the existing ones:
   `DATABASE_URL=… DB_SCHEMA=schoolpay npm run db:migrate -- baseline --through 0038`. Migration 0039 grants the app role:
   ```sql
   grant select, insert, update, delete on all tables in schema schoolpay to schoolpay_app;
   grant usage, select on all sequences in schema schoolpay to schoolpay_app;
   grant execute on all functions in schema schoolpay to schoolpay_app;
   ```
   Migration 0017 backfills a SchoolPay ID and institutional address for every existing student and account.
2. Set `CRON_SECRET` in Vercel (the subscription job is added to `vercel.json`).
3. Merge; Vercel deploys `main`.
4. Check `/api/health` returns `{"status":"ok"}`.

## Checklist

| Area | State |
| --- | --- |
| Security headers (CSP, frame-ancestors, nosniff, referrer policy) | ✅ `next.config.ts` |
| Rate limiting (DB-backed, multi-instance) | ✅ sign-in, reset, activation, document checks, bulk messages |
| Account lockout | ✅ 5 failures → 15 minutes |
| MFA | ✅ TOTP, email OTP, backup codes; per-role requirement |
| Secrets in logs | ✅ tokens stored hashed; merchant credentials stored encrypted, never shown or logged; webhook payloads contain no card data |
| Tenant isolation | ✅ app layer + composite FKs · PostgreSQL policies for the website's role (0039), active after the switch in TENANT_ISOLATION.md |
| Financial audit trail | ✅ `audit_log` (who) + `finance_events` (what changed, trigger-written, append-only) |
| Idempotency | ✅ counter payments, checkout settlement, webhooks, invoice month generation, admission approval |
| Backups | ✅ verified, encrypted school backups and a tested restore drill · ⚠ live Supabase is on the Free plan: no managed backups and no point-in-time recovery, see RELEASES_AND_RECOVERY.md |
| Error monitoring | ⚠ Only Vercel logs. Add Sentry (or similar) with PII scrubbing. |
| File storage | ⚠ Admission files in Postgres `bytea`; move to private object storage before scale. |
| Email deliverability | ⚠ Needs a real SMTP / transactional provider with SPF/DKIM on the sending domain. |
| Load | ✅ measured earlier: ~170 rps p50 ~230 ms on 4 cores (see README) |

## Verdict

* **Real-school pilot:** ready once migrations are applied, SMTP is configured, `SHOW_DEMO_ACCOUNTS=false`, backups/PITR
  are enabled and online payments stay in demo (or one gateway is integrated with its real callback). Run the pilot
  with cash/bank collection at the counter, which is fully implemented and tested.
* **Public commercial launch:** not yet. Needs a gateway validated in its official sandbox, object storage, error monitoring,
  automated backups/restore drills, legal pages reviewed, and a support process.
