# Releases and recovery

## Checks on every change

`.github/workflows/ci.yml` runs on each pull request and on `main`: lint, types and unit tests; the migration and restore tests; a production
build; and the browser tests in four parts. Everything uses a PostgreSQL inside the job. No secret and no real database is involved.

| Command | What it does |
| --- | --- |
| `npm run lint`, `npm run typecheck`, `npm test` | Static checks and unit tests |
| `npm run test:db` | Fresh install, upgrade, safe rerun, parallel deploys, failed migration, restore drill. Needs `TEST_DATABASE_URL` on a local server |
| `npm run build:e2e` then `scripts/test-e2e.sh [--shard 1/4] [spec]` | Browser tests against the production build, connected as the restricted role |

## Migrations

`schema_migrations` records each file with a checksum. `npm run db:migrate` applies only files that are not in it.

* Each file runs in **one transaction together with its ledger row**. A file that fails leaves nothing behind. Files before it stay applied, so fix it and run again.
* Two deploys at once are safe: each file waits for a lock and then looks at the ledger again.
* An applied file must never be edited, removed or overtaken by a lower number. The command stops and says which file.
* A file can't use statements that don't run in a transaction, such as `create index concurrently`.

| Command | Use |
| --- | --- |
| `npm run db:migrate` | Apply what is new |
| `npm run db:migrate -- status` | What is applied, what is pending, what is wrong. Exit code 1 when something needs attention |
| `npm run db:migrate -- baseline --through 0038` | For a database that was set up before the ledger. Replays the files into an empty scratch schema (always rolled back), compares it with the real one and records the files only when nothing is missing |
| `npm run db:migrate -- sql --from 0039` | The pending files as one SQL file, for the Supabase SQL Editor |
| `npm run db:migrate -- baseline-sql --through 0038` | The baseline rows as SQL, when the command can't reach the database |

## Releasing

1. CI is green on the pull request.
2. **Staging** (a separate Supabase project with no real families): `db:migrate -- status`, `db:migrate`, deploy, smoke tests.
3. **Take a backup of production** and note the time. Check that the last scheduled one is verified.
4. Production, with approval: `db:migrate -- status`, then `db:migrate`, *before* the deploy. Migrations only add, so the running version keeps working.
5. Merge. Vercel deploys `main`. Run the smoke tests.

**Smoke tests:** `/api/health` is `ok` and `/platform/audit` shows every service healthy. Sign in as a school administrator, an accountant, a parent and the platform
owner. Open Fee records, one receipt and one report. Look at Reconciliation for new exceptions. On staging only, also collect one fee at the counter and pay one invoice through the simulator.

**When a release goes wrong:** a failed migration has already rolled itself back, and the old version is still running. For a fault in the
application, use *Instant Rollback* in Vercel: the added columns do no harm. Don't write "down" migrations under pressure. Correct data with a new migration.
Restore only when data was destroyed.

## Backups

There are two, for different accidents.

1. **Managed database backup (Supabase)** covers losing the whole database. Daily backups and point-in-time recovery depend on the plan.
   **Still to be verified in the dashboard: which plan is active, and whether point-in-time recovery is on.** Until someone has checked, treat it as *not configured*.
2. **Encrypted school backup (`npm run backup:work`)** covers one school's data. An administrator asks for it under Settings, Backup and restore. The worker takes a consistent
   snapshot, encrypts it, rebuilds it in the staging database, and marks it verified only when every row count, balance, receipt and attachment checksum is the same.

The inventory is in `scripts/backup-scope.ts`. It includes enrollments, invoices and their lines, payment attempts, provider events, receipts, refunds, exceptions, the cash book,
payment methods, and the files families uploaded (they are stored in the database). Tables left out are listed there with the reason. The worker stops
when a table is in neither list.

**Not in the backup file, keep these separately:** `BACKUP_KEY_HEX`, `PAYMENT_SECRETS_KEY` (without it the restored merchant credentials can't be read, and each school has to enter them again), the other server settings, and the release the backup was made with: a backup is only accepted by the worker of the same migration set.

## Restoring

1. An administrator chooses a verified backup and gives a reason. A **different** person, the platform owner, approves it under Platform, Staged recovery.
2. `npm run backup:work` rebuilds the school in its own schema `sp_recovery_…` in the separate `schoolpay_restore_*` database. The source is only read.
3. The same screen then shows each figure of the backup next to the restored copy. All must say *Same*.
4. To look at the copy or keep collecting fees in an emergency, start the same release with `DATABASE_URL` on the staging database and `DB_SCHEMA=sp_recovery_…`. The restored copy continues the receipt numbers. Set the same `PAYMENT_SECRETS_KEY`.
   Leave `PAYMENTS_LIVE` empty until step 5 is done.
5. Ask each provider's portal and the bank for everything after the backup time, and enter what is missing.
6. Copying rows back into the live school is a reviewed, separate change. The worker never does it.

`npm run test:db` performs this drill on disposable databases on every pull request. Repeat it by hand on staging each quarter and after every change to the money tables.

## Who, how much, how fast

These are starting values. The owner of the service has to confirm them.

| Question | Starting value |
| --- | --- |
| Who owns recovery | The platform owner (super admin). The school's administrator requests, the platform owner approves and runs it |
| Data loss that is acceptable | 5 minutes with point-in-time recovery. **Without it, up to 24 hours**: receipts of that day have to be entered again from paper and bank records |
| Time until service is back | 4 hours for the whole service, 1 working day for one school |
| How often | School backup daily and before each month-end close; restore drill every quarter |
