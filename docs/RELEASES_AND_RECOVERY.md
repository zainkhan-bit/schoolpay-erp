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

**When a release goes wrong:** a failed migration has already rolled itself back, and the old version is still running. For a fault in the application, roll back as below.
Don't write "down" migrations under pressure. Correct data with a new migration. Restore only when data was destroyed.

## Rolling back

1. Vercel, Deployments, the last good one, *Instant Rollback*. On your own machine: start the previous build. The new columns and tables stay.
2. **Only when going back to a release from before the school isolation (565830c or older) and isolation is already switched on:** run `alter role schoolpay_app bypassrls` as the owner. Without it nobody can sign in, and no data is shown. After going forward again: `alter role schoolpay_app nobypassrls`.
3. Smoke tests. Then look for payments taken during the change under Reconciliation.

Files sent while such an old release runs still go to quarantine. That release shows them as empty; they open once the new release is back and the scan is clean.

`node scripts/rollback-rehearsal.mjs <folder with the previous release, built>` rehearses this. Result on 22 December 2026 with 565830c and migrations 0039 to 0046, on a test computer:

| Step | Result |
| --- | --- |
| Migrations while the old release was running | 2.4 s; it kept signing people in and taking payments |
| New release that can't reach the database | `/api/health` answers 503, so the smoke test stops the release |
| Back to the old release | Pages again after 3.8 s |
| Back with isolation on | Fails closed; 3.8 s from step 2 to a finished payment |
| Payments before, during and after | All there once, every invoice right |

Vercel's own rollback button was not part of this.

## Backups

There are two, for different accidents.

1. **Managed database backup (Supabase)** covers losing the whole database. **The live project is on the Free plan, which has neither daily backups nor point-in-time recovery.** Daily backups come with Pro, point-in-time recovery is an add-on to it.
2. **Encrypted school backup** covers one school's data. The worker takes a consistent snapshot, encrypts it, rebuilds it in the staging database, and marks it verified only when every row count, balance, receipt and attachment checksum is the same.

Until the plan changes, the second one is the only backup there is. Run it on a machine that is neither Vercel nor Supabase:

| Command | When |
| --- | --- |
| `npm run backup:work -- --daily` | Every hour. Makes the daily backup of each running school, retries failed ones, makes missing second copies, removes expired files, and works on requests from the screens |
| `npm run backup:check` | Weekly, and after changing the key. Opens the newest backup of every school in both places |

| Setting | Meaning |
| --- | --- |
| `BACKUP_PRIVATE_DIR` | Folder for the files, readable only by the worker's account (0700) |
| `BACKUP_COPY_DIR` | A second place that the same accident can't reach: another disk, or a bucket mounted as a folder |
| `BACKUP_KEY_HEX` | 64 hex characters. Keep it in a password manager that at least two people can open, not next to the files. Each backup records which key it needs, as a short fingerprint |
| `BACKUP_STAGING_URL` | Database `schoolpay_restore_…` on another server |
| `BACKUPS_EXPECTED` | On the website, optional. From the first verified backup on, the website alerts by itself when a school has none for 26 hours, or when there was no restore drill for 100 days. `1` expects backups before the first one, `0` turns the alerts off |

**Kept:** the newest backup of each of the last 14 days, 8 weeks and 12 months. The newest is never removed. Platform, Backups & recovery shows the last good backup, its copy and the last drill per school.

The inventory is in `scripts/backup-scope.ts`. It includes enrollments, invoices and their lines, payment attempts, provider events, receipts, refunds, exceptions, the cash book,
payment methods, and the files families uploaded (they are stored in the database). Tables left out are listed there with the reason. The worker stops
when a table is in neither list.

### On GitHub, without a machine

`.github/workflows/backup.yml` runs once a day at about 01:40 Pakistan time. It copies every running school, encrypts the copy, restores it into a throwaway database, compares the figures and stores the encrypted file in a private bucket. Then it fetches the bucket again and proves that every newest backup opens. Nothing is kept on GitHub, and the log holds only numbers. One run a day means up to 24 hours can be lost.

1. Create a private bucket (Cloudflare R2, Backblaze B2, or any S3 service) in an account other than Supabase's, and an access key for that bucket only.
2. Make the encryption key: `openssl rand -hex 32`. Keep it in a password manager that two people can open. Without it no backup can be read.
3. In the repository's settings, *Secrets and variables, Actions*: secrets `BACKUP_DATABASE_URL` (the `postgres` user through Supabase's session pooler, port 5432), `BACKUP_KEY_HEX`, `BACKUP_BUCKET_KEY_ID`, `BACKUP_BUCKET_SECRET`; variables `BACKUP_BUCKET`, `BACKUP_BUCKET_ENDPOINT`, and last `BACKUPS` = `1`.
4. *Actions, Backup, Run workflow*, and look for a green run.
5. *Actions, Restore drill, Run workflow*. It fetches the files from the bucket, rebuilds every school in a throwaway database, compares all figures, and opens an invoice, a receipt and a document in the app. The live database is only read, until the date of the drill is noted there. The copy gets no payment, mail or message settings, so nothing leaves it. It repeats by itself on the 2nd of each month.

Both workflows were rehearsed on 24 December 2026 with their own steps against a storage server that speaks S3: 11 schools (1,248 students, 3,744 invoices, 3,393 payments) backed up, stored and opened from the bucket in 25 s; the drill restored them with 118 equal figures each in 22 s and had opened the three documents after 23 s. A wrong key was refused.

Requested restores stay open until a worker on a machine picks them up (the workflow passes `--no-restore`, because its restore database is thrown away).

**Not in the backup file, keep these separately:** `BACKUP_KEY_HEX`, `PAYMENT_SECRETS_KEY` (without it the restored merchant credentials can't be read, and each school has to enter them again), the other server settings, and the release the backup was made with: a backup is only accepted by the worker of the same migration set.

## Restoring

1. An administrator chooses a verified backup and gives a reason. A **different** person, the platform owner, approves it under Platform, Backups & recovery.
2. `npm run backup:work` rebuilds the school in its own schema `sp_recovery_…` in the separate `schoolpay_restore_*` database. The source is only read.
3. The same screen then shows each figure of the backup next to the restored copy. All must say *Same*.
4. To look at the copy or keep collecting fees in an emergency, start the same release with `DATABASE_URL` on the staging database and `DB_SCHEMA=sp_recovery_…`. The restored copy continues the receipt numbers. Set the same `PAYMENT_SECRETS_KEY`.
   Leave `PAYMENTS_LIVE` empty until step 5 is done.
5. **Payments after the backup time** are not in the copy. List them from the counter's paper receipts, the bank statement and each provider's portal. Enter counter and bank payments under Collect fee with their old reference; they get new receipt numbers, so tell the families. For online payments, open Reconciliation and record the provider's confirmation. Then compare the day's total with bank and provider.
6. Copying rows back into the live school is a reviewed, separate change. The worker never does it.

`npm run test:db` performs this drill on disposable databases on every pull request. Repeat it by hand on staging each quarter and after every change to the money tables.

`node scripts/recovery-rehearsal.mjs` also measures it and works on the restored copy in a browser. Result on 22 December 2026, on a test computer, for a school with 1,248 students, 3,744 invoices and 3,393 payments (25 MB file):

| Step | Time |
| --- | --- |
| Backup, with the proof in the staging database | 7 s |
| Restore, all figures equal, source unchanged | 5 s |
| From the approved request until an accountant opened an old invoice and receipt, an administrator a document, and the payment made after the backup was entered again | 10 s |

Repeated on 23 December 2026 from Supabase's PostgreSQL 17.12 into a separate PostgreSQL 17 server, with the steps of `backup.yml` except the bucket: 12 schools backed up and proved in 29 s (26 MB), two schools restored in 6 s with every figure equal. A damaged file and a wrong key were both noticed by `backup:check`. The full recovery with a browser took 9.4 s.

In that test everything after the backup was lost, one payment. With daily backups that is **up to 24 hours**. A real recovery takes longer: noticing, deciding, approving, entering the missing payments.

## Who, how much, how fast

These are starting values. The owner of the service has to confirm them.

| Question | Starting value |
| --- | --- |
| Who owns recovery | The platform owner (super admin). The school's administrator requests, the platform owner approves and runs it |
| Data loss that is acceptable | 5 minutes with point-in-time recovery. **Without it, as now, up to 24 hours**: receipts of that day have to be entered again from paper and bank records |
| Time until service is back | 4 hours for the whole service, 1 working day for one school |
| How often | School backup daily and before each month-end close; restore drill every quarter |
