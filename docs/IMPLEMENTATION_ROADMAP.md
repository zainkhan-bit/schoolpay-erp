# Implementation roadmap (prioritised)

## Next (before a paid pilot)
1. Apply migrations 0016–0019 on Supabase and grant the app role (see PRODUCTION_READINESS.md).
2. Configure SMTP with SPF/DKIM; set `SHOW_DEMO_ACCOUNTS=false`, `CRON_SECRET`, `APP_URL`.
3. Enable Supabase PITR and run one restore drill.
4. Error monitoring (Sentry) with request ids and PII scrubbing.

## Then (before public launch)
5. **Real payment gateways**: JazzCash / Easypaisa / Stripe adapters that translate each provider's callback into the
   signed SchoolPay webhook (or verify the provider's own signature directly), plus a daily reconciliation pull.
6. **Per-tenant RLS for the app role**: run each request's queries in a transaction with `set_config('app.school_id')`,
   add `using (school_id = current_setting('app.school_id')::int)` policies, and drop `bypassrls` from `schoolpay_app`.
7. **Object storage** for admission files and documents (private bucket, signed URLs), with `max_storage_mb` enforcement.
8. Custom-domain verification (DNS TXT) for institutional email domains; optional mailbox provisioning via Google Workspace / Microsoft 365.
9. Platform self-service payment of SchoolPay invoices (same webhook path), dunning emails before expiry.

## Later
10. Per-module feature entitlements per plan (today plans limit counts; every module is available on every plan).
11. Parent multi-school view (one login across schools for families with children in two SchoolPay schools).
12. Data export/erasure workflows for privacy requests.
