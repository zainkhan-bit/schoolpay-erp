# Engineering progress log

Branch: `claude/project-thread-1y3f2i` (builds on PR #10 "Email and WhatsApp alerts", merged into the branch).

## 2026-12-05 — production SaaS hardening

### Done and tested
- [x] Discovery: stack verified (Next 16.5, React 19.3, TS, Tailwind 4, postgres.js, Zod 4, Vitest, Playwright, Vercel bom1); 89 tables, 180 pages, 17 route handlers.
- [x] Audit written (docs/TECHNICAL_AUDIT.md) — 6 P0, 12 P1, 5 P2 findings.
- [x] Permanent SchoolPay student ID + enrollment history + configurable admission numbers (migration 0017).
- [x] Transfer-in by SchoolPay ID + date of birth; re-admission on the same record.
- [x] Institutional email identities for all school accounts; sign-in by email, school email or student ID.
- [x] Account activation (one-time 14-day links, class activation slips), suspend / reactivate with reason.
- [x] Finance integrity (migration 0018): tenant-consistent FKs, amount checks, immutable payments, append-only finance log.
- [x] Idempotent counter payments; atomic online checkout settlement; signed, de-duplicated gateway webhooks.
- [x] Late-fee policy; partial-refund and reversal status fixes.
- [x] Subscriptions (migration 0019): plan limits, trial/grace days, read-only after grace (central guard), pay-before-activate, daily lifecycle job, plan editor fields.
- [x] `/api/health`, shared cron auth, docs.
- [x] Unit tests: identity, subscription rules, webhook signatures (19 new; 84 total pass).
- [x] E2E `e2e/saas.spec.ts` (9 tests) pass; full regression suite — see PR description for the latest run.

### Not done (and why)
- Real gateway run — the JazzCash adapter is built and tested against a local simulator; it needs sandbox and merchant credentials (ONLINE_PAYMENTS.md).
- Switching the per-tenant RLS policies (0039) on for the live role, after staging: TENANT_ISOLATION.md.
- Object storage for uploads, DNS verification of custom domains, mailbox provisioning — external services.
- Migrations 0016–0019 are **not applied to the live Supabase database** (needs the owner's go-ahead; the live site must not
  get this code before the migrations).
