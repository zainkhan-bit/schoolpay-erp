# SchoolPay SaaS completion plan

This is a working implementation and verification backlog. A module is complete only when its server-side authorization, validation, persistence, failure states, auditability and relevant automated tests are verified. A page existing is not evidence that a workflow is complete. Statuses refer to this checkout, not a deployed service.

## Delivery order and gates

1. **Baseline:** install locked dependencies; record lint, typecheck, unit, build, migration and end-to-end results using an isolated disposable database. Never seed a real database. Inventory existing features, permissions, integrations and schema.
2. **Safety and trust:** correct misleading backup, GPS and biometric behavior; fix webhook retry recovery; review record-level permissions, tenant boundaries, secret and demo controls. Add negative and failure-recovery tests. Design tenant RLS across application, jobs and privileged platform paths before changing database roles.
3. **Reliability:** migration and release process, CI, monitoring, restore runbook and tested backups, durable jobs, notification retries, private file storage, security and privacy lifecycle. Each external dependency needs staging evidence.
4. **Core ERP:** verify and complete onboarding/multi-campus, admissions and identity, students/guardians, academics and timetables, attendance, exams and results, fees and finance, HR/payroll, library, transport, communications, reports and document workflows. For each: map roles and state transitions, repair invariants and errors, add meaningful unit/integration/role and tenant tests, and record remaining requirements.
5. **SaaS operations:** subscription lifecycle and entitlement enforcement, billing, tenant onboarding and offboarding, data export, audit, access controls, support operations and privacy.
6. **External integrations:** implement provider-specific payments and reconciliation only against selected provider contracts and sandbox; authenticated GPS and device integration against supported hardware; verified email/WhatsApp. Label unavailable and demo paths honestly until independently validated.
7. **Release:** staged migration and smoke tests, cross-tenant/role security testing, payment concurrency/failure tests, recovery drill, load, accessibility, mobile, privacy/legal and operational ownership. Public launch depends on evidence, not on this document alone.

## Priorities and immediate work

- P0: Prevent false backup/recovery claims and simulated device/location data being represented as live; close payment event loss on retry; assess sensitive report-card access; protect production from demo modes.
- P0: Tenant isolation, scoped authorization and recoverable backups with verifiable restore. These require comprehensive integration tests and a non-bypass database role; do not claim completion without a real isolated database test.
- P1: Notifications and background jobs; observability; file storage; subscription limits and entitlements; complete critical domain workflows and CI.
- P2: Operational enhancements, optional mobile/API/live update and integrations depending on product contracts.

## Verification and dependency constraints

The current workspace has no configured database or provider credentials. Use disposable local infrastructure when available; do not touch or seed production. Real payment certification, cloud deployment, production restore, live device behavior and provider deliverability cannot be claimed without their external systems. Each change must report tests actually run and remaining gaps. See `/workspace/SchoolPay_SaaS_ERP_Assessment.md` for the initial inventory and evidence.

## Progress

- Plan created; baseline checks and P0 fixes in progress.

### First implementation increment

- Added recovery of a persisted but unprocessed payment webhook on provider retry, using the original stored payload; settlement remains idempotent. Added a regression test for interruption and replay. Provider certification, autonomous retry and operator reconciliation are still outstanding.
- Replaced backup creation and restore claims with an unverified status; legacy audit entries are not treated as backups. Actual managed backup integration and restore drills remain outstanding.
- Prevented simulated biometric sync from marking devices online or resolving attendance exceptions; device integration remains outstanding.
- Disabled GPS simulation in production and labelled transport tracking as not connected. Real tracking and validation remain outstanding; old stored positions are not evidence of a real feed.
- Restricted teachers' student-record helper access to assigned sections, restricted report-card roles and student-document visibility. This is a targeted fix, not a comprehensive authorization audit or tenant RLS implementation.
- Baseline: 93 unit tests passed; typecheck passes after generating Next.js route types. Lint reports two existing seed-script warnings. Build attempted but could not fetch Google Fonts from this environment. No database-backed or provider-backed tests have been run.
