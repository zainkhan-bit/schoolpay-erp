# School Pay ERP

A multi-tenant school ERP platform where each school runs its own workspace for admissions, fees, attendance, academics and family communication, all managed under one Super Admin.

> Semester project for Software Construction & Development (BSSE5-2), Riphah International University.
> Developed by **Muhammad Zain Khan**.

## Roles
| Role | Main modules |
|---|---|
| Super Admin | Schools, signup requests, subscription plans & billing, audit & health |
| School Admin | Command center, students, admissions, academics, timetable, exams, documents, reports, settings |
| Teacher | Attendance, gradebook, homework |
| Accountant | Fee collection, cash book, expenses, invoices, payment reconciliation |
| HR Officer | Employees, leave & payroll, offer/appointment letters |
| Librarian | Catalog, issue & return |
| Transport Manager | Routes, vehicles & drivers, GPS live tracking |
| Parent | Child overview, fees & online payment, attendance, results, bus tracking |
| Student | Homework, timetable, results, documents & notices |

## Key features
- Online admission with review/approval flow
- Fee collection, receipts and online payment gateway
- Biometric attendance sync with exception handling
- Certificate, character certificate & ID card generation (with public verification)
- Transport GPS tracking for parents
- AI assistant, roles & permissions, localization

## Tech stack
- **Next.js 16** (App Router, server components and server actions) with **React 19** and **TypeScript**
- **Tailwind CSS v4** design tokens taken from the Figma file
- **PostgreSQL** (local) through `postgres`; every school-owned row carries `school_id`, and Row Level Security is on for every table with no public policies
- **zod** validation on every form, **bcrypt** passwords, hashed session and reset tokens, account lockout, optional two-step sign-in, idle timeout and a full audit log
- **Claude** (`claude-opus-5-5`) for the optional AI assistant; it falls back to built-in drafts when no API key is set
- **Vitest** unit tests and **Playwright** end-to-end tests

## Getting started
```bash
npm install
cp .env.example .env.local        # set DATABASE_URL (and optionally DB_SCHEMA, ANTHROPIC_API_KEY)
npm run db:reset                  # create tables and load the demo school
npm run dev                       # http://localhost:3000
```

### Demo accounts
All demo accounts use the password `SchoolPay#2026`.

| Role | Email |
|---|---|
| Super Admin (asks for a demo one-time code shown on screen) | super@schoolpay.pk |
| School Admin | admin@cedar.edu.pk |
| Accountant | accounts@cedar.edu.pk |
| Teacher (class teacher of 6A) | teacher@cedar.edu.pk |
| HR Officer | hr@cedar.edu.pk |
| Librarian | library@cedar.edu.pk |
| Transport Manager | transport@cedar.edu.pk |
| Parent (two children) | parent@cedar.edu.pk |
| Student | student@cedar.edu.pk |

## Tests
```bash
npm run typecheck && npm run lint
npm test                          # unit tests
npm run test:db                   # migrations and restore drill, needs TEST_DATABASE_URL on a local server
npm run test:e2e -- --trace off   # end-to-end, needs the demo data loaded
```

## Running in production
```bash
npm run build
npm run start:cluster             # one server process per CPU core on $PORT (default 3000)
npm run load-test -- mixed 50 20                     # needs a local copy with load data, see docs/CAPACITY.md
```
Measured on a 4-core machine with 9,348 students: 300 active people clicking every 3 seconds met the limits. Method, conditions and limits: docs/CAPACITY.md.

## Project layout
| Path | What lives there |
|---|---|
| `src/app/(site)` | Public website, contact and demo forms |
| `src/app/(auth)` | Sign in, registration, password reset, verification |
| `src/app/(app)/<role>` | One workspace per role (admin, accountant, teacher, hr, library, transport, parent, student, platform) |
| `src/app/(app)/(common)` | Inbox, notifications, search, account, receipts, invoices, documents, report cards |
| `src/lib/actions` | Server actions (all writes are validated, permission-checked and audited) |
| `src/lib/queries` | Read queries shared by pages |
| `db/migrations` | SQL schema, applied in order by `npm run db:migrate` |
| `scripts/generate-seed.ts` | Builds the demo school (1,248 students, 80 staff, fees, exams, transport) |

## Demo integrations
No real money moves and no messages leave the system in the demo:
- **Online payments** open a stand-in provider page where you approve, decline or cancel. A live integration would confirm payments with the provider's signed webhook.
- **SMS** campaigns are recorded as delivered notification jobs. **Email and WhatsApp alerts** are queued and logged as "demo" until their keys are set (see below).
- **Sign-in emails** (two-step codes, password reset and invite links) are shown on screen until SMTP is set up (see below).
- **Bus GPS** is simulated from the trip's start time along the route's stops.

## Scheduled reports

In **School Admin → Reports**, choose report types and eligible school accounts, then enable delivery for a weekday and time in the school's timezone. Older schedules with free-text recipients stay paused until an administrator selects school accounts.

Apply the database migrations with `npm run db:migrate`. Configure SMTP and set `CRON_SECRET`, then configure your scheduler to call `GET /api/cron/notifications` with `Authorization: Bearer <CRON_SECRET>` every five minutes. The app checks the latest occurrence within a 24-hour catch-up window and queues it once. Report emails link to a sign-in-protected pack for the previous seven complete school-local dates. The Reports screen shows demo, queued, sent, and failure outcomes. Failed deliveries use the existing notification retry policy.

## Report filters and student promotion

- **Filters** on fee records (`/accountant/fees`), students, transfers (`/admin/transfers`) and reports: calendar date presets, custom dates, academic year, class, section and status. Exports match the filtered list.
- **Promotions** (`/admin/promotions`, school admin): publishing the exam marked as the year's final exam promotes students who passed and lists everyone who needs a decision. Add the next academic year before publishing so places can be held.
- Rules, defaults and data model: [docs/PROMOTION_AND_FILTERS.md](docs/PROMOTION_AND_FILTERS.md).
- Passing percentage, one student's placement and teacher assignments: [docs/PASSING_PLACEMENT_TEACHERS.md](docs/PASSING_PLACEMENT_TEACHERS.md).

## Academic calendar and teacher cover

- **Academic calendar** (`/calendar`, every school role): term dates, holidays, exams, parent-teacher meetings, staff meetings and events, with a month grid and an upcoming list. The school admin adds, edits and deletes dates, chooses who sees each one (everyone, staff, teachers only, parents or students) and can notify them. "Add standard dates" fills in term start and end plus Pakistan's fixed national holidays.
- **Cover & substitutes** (`/cover`, school admin and coordinators with staff access): when HR approves a teacher's leave, the admin and those coordinators get an "Arrange cover" notification. The planner lists every lesson the absent teacher would teach that day and suggests free teachers, same subject first and then whoever has covered least this week. Assign one by one or auto-assign all; the substitute is notified and sees the lesson on their dashboard. Holidays on the calendar need no cover.
- **Teachers-only announcements**: announcements can target teachers only, in addition to everyone, staff, parents or students.

## Email and WhatsApp alerts

Whenever something changes, the people concerned get an app notification, and the same alert goes out by **email** and **WhatsApp**:
fee vouchers issued, payments received, fee reminders, absences, leave requests and decisions, results and date sheets, calendar events,
announcements, homework, bus updates, cover lessons and payslips, library reminders, new messages and new admission applications.
Applicants without an account get admission decisions by email.

- **Alert settings** (`/account/notifications`, every user): turn email and WhatsApp on or off, set the WhatsApp number (defaults to the profile phone) and tick which topics go to each channel. WhatsApp is off until the person opts in, as WhatsApp's rules require. "Send me a test alert" checks both channels.
- **School switches and log** (`/admin/notifications` → Email and WhatsApp alerts): the admin can turn either channel off for the whole school, see the last deliveries with their status, and push the queue out now.
- How it works: a database trigger turns every new notification into queued deliveries (one statement per bulk insert), following each person's choices. The queue is sent in the background after signed-in requests and by a daily cron (`/api/cron/notifications`, protected by `CRON_SECRET`); failures are retried up to 3 times.
- Email uses the same SMTP settings as sign-in emails. Demo accounts (`DEMO_EMAIL_DOMAINS`) are never emailed.

### Getting WhatsApp keys (WhatsApp Business Cloud API, Meta)
1. Go to developers.facebook.com → My Apps → Create app → choose **Business**, then add the **WhatsApp** product.
2. In WhatsApp → API Setup you get a free test number. Copy the **Phone number ID**. Add up to 5 of your own numbers as test recipients.
3. Make a permanent token: business.facebook.com → Settings → Users → **System users** → add an admin system user → Assign assets (your app, full control) → **Generate token** with `whatsapp_business_messaging` and `whatsapp_business_management`, expiry "Never".
4. Create the message template: WhatsApp Manager → Message templates → Create → Category **Utility**, name `school_update`, language **English**, body:
   ```
   New update from {{1}}:
   *{{2}}*
   {{3}}
   Details: {{4}}
   Thank you.
   ```
   Give sample values (e.g. "Cedar School", "Fee voucher issued", "December fee voucher for Ali: PKR 8,500, due 10 Dec.", "http://localhost:3000/parent/fees") and submit. Approval usually takes minutes.
5. Add `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` and `CRON_SECRET` (any long random text) to `.env.local`, then restart the app. If you named the template differently, also set `WHATSAPP_TEMPLATE` (and `WHATSAPP_TEMPLATE_LANG`). For scheduled delivery, call `/api/cron/notifications` with `Authorization: Bearer <CRON_SECRET>` from a scheduler.
6. To message any parent (not only test numbers), add your school's own phone number in WhatsApp Manager, verify the business and add a payment method. Meta charges per utility message.

## Sign-in security
- Passwords hashed with bcrypt; 5 wrong passwords lock the account for 15 minutes (a password reset unlocks it); every sign-in event is in the audit log.
- Rate limits (kept in the database, so they hold across servers): sign-in per network and per account, password reset, school registration, online admission, contact forms, school lookup and certificate checks.
- Browser security headers on every page: Content-Security-Policy, HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy.
- Fee challans and receipts are visible only to the school admin, accountants and the student's own family; payslips only to HR, accounts, the admin and the employee.
- Uploaded files are checked by their content, not only their name or type label.
- Two-step verification with three methods: **authenticator app** (Google or Microsoft Authenticator, RFC 6238 codes, set up by QR code), **email code** (6 digits, 10 minutes), and **10 one-time backup codes**.
- Each sign-in challenge allows 5 wrong codes; email codes can be resent once a minute and at most 6 times an hour.
- Password reset links go only to a verified personal email, expire in 30 minutes and sign out every device; invites expire in 7 days. Without a verified email a guardian or the school office helps: [docs/ACCOUNT_RECOVERY.md](docs/ACCOUNT_RECOVERY.md).
- My account shows signed-in devices, with "Sign out all other devices".
- Without email set up, sign-in codes and reset links are shown on screen only for the public demo accounts (`DEMO_EMAIL_DOMAINS`: in development `cedar.edu.pk,beacon.edu.pk,schoolpay.pk`, in production none unless set). The demo sign-in buttons on /login follow `SHOW_DEMO_ACCOUNTS` the same way, and `npm run db:seed` refuses to wipe a non-local database unless `ALLOW_DEMO_SEED=yes`. Every other account needs real email, an authenticator app or a backup code.
- Each school sets up its own bank, wallet and merchant accounts, with a default and backups. Transfers are confirmed by an accountant; a checkout payment is posted only after the server has confirmed it with the provider. The built-in demo page is for development.
- Local test servers can set `RATE_LIMITS=off` so the test suite can sign in many times from the same machine.
- Real email: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (and optionally `MAIL_FROM`, `APP_URL`). A Gmail account with an App password works.

## Student IDs, school email and accounts

* Every student gets a permanent **SchoolPay ID** (8 digits with a check digit) at admission. It never changes through
  promotions, re-admission or transfers between SchoolPay schools. Search works by name, admission number or this ID.
* Every account gets an institutional sign-in address: `<ID>@students.<domain>`, `tch00012@staff.<domain>`,
  `parent00012@parents.<domain>` (domain set in **Settings → IDs & school email**, default `<slug>.schoolpay.pk`).
  These are sign-in identities, not mailboxes. A school that has real mailboxes on its own domain can connect them for alerts.
* Sign in with personal email, school email or student ID. Student and parent accounts are created from the student profile
  (or a whole class at once with printable activation slips) and activated by the person choosing their own password.

## Subscriptions and plan limits

Plans set prices, student/staff/campus limits, trial and grace days (Platform → Plans). Limits are enforced on the server.
After the period plus grace ends the school becomes read-only (nothing is deleted) until a renewal invoice is paid.
Monitoring, alerts and the health address: [docs/MONITORING.md](docs/MONITORING.md).

A daily job (`/api/cron/subscriptions`, needs `CRON_SECRET`) issues renewal invoices, flags overdue ones, expires lapsed
subscriptions and applies school late fees. Rules, schedulers and payment tracing: [docs/BILLING_AND_FOLLOW_UP.md](docs/BILLING_AND_FOLLOW_UP.md).

## Online fee payments

Bank and wallet transfers checked by staff, JazzCash and Easypaisa checkout, and a demo page for development. Every school connects its own accounts. Setup,
environment variables, callback addresses, testing and the go-live checklist are in [docs/ONLINE_PAYMENTS.md](docs/ONLINE_PAYMENTS.md).
`npm run payments:simulator` runs a local JazzCash and Easypaisa stand-in; the `online-checkout` and `payment-*` browser tests need it.

`POST /api/payments/webhook/<jazzcash|easypaisa|stripe|bank>` still accepts School Pay's own signed events
(`x-schoolpay-signature: t=<unix>,v1=<hex HMAC-SHA256("t.body", PAYMENT_WEBHOOK_SECRET_<PROVIDER>)>`, body
`{ event_id, intent_id, status, amount, provider_ref }`) for demo checkouts. It can't settle an attempt on a real merchant account.

## Team
- M. Zain Khan (66157)
- Sameer Abdullah (64860)

## Audit remediation rollout

Apply migrations with `npm run db:migrate` against the intended database before starting the updated app. Releases, rollback, the migration ledger, backups and restores are described in docs/RELEASES_AND_RECOVERY.md, capacity and load tests in docs/CAPACITY.md, upload scanning in docs/UPLOAD_SCANNING.md, and school data isolation in docs/TENANT_ISOLATION.md. The seeded test database can use `PAYMENTS_DEMO=1`. Leave demo checkout disabled on live instances. Merchant accounts and online payment settings are described in docs/ONLINE_PAYMENTS.md. School subscription requests create an unpaid invoice. A Super Admin can record independently verified settlement with a reference. That recording applies the requested plan once.

Backup requests are durable queue records. Only a verified artifact appears as restorable, and audit-only legacy rows do not count as snapshots. Configure `BACKUP_PRIVATE_DIR` as an absolute path on a private local volume with mode 0700, `BACKUP_KEY_HEX` as a 32-byte key in hex, and `BACKUP_STAGING_URL` as a separate PostgreSQL database named `schoolpay_restore_*`. Run `npm run backup:work -- --daily` from the project root every hour, and set `BACKUP_COPY_DIR` for a second copy. Keep the key and matching migrations available for recovery. The worker encrypts a school snapshot and rehearses recovery before marking it verified. A Super Admin must approve a school restore request. The worker restores it into a new staging schema listed on the platform backups screen. Retain or remove staging schemas under your operational recovery procedure. Restores leave the source database intact.

The normalized device bridge accepts JSON at `POST /api/device-events`. Configure `DEVICE_BRIDGE_KEYS` as JSON mapping each school slug to its own bridge key of at least 32 characters. Keep these keys on the server and approved bridge only. The bridge signs the exact UTF-8 body with HMAC-SHA256 over `timestamp + "." + body`, using Unix milliseconds in `X-Device-Timestamp` and hex in `X-Device-Signature`. The common event fields are `kind`, `school`, `device`, `id` and `observedAt` (ISO-8601 with zone). A `gps` event also sends `latitude`, `longitude` and optional speed in km/h. A `biometric` event sends a mapped staff `person` identifier and `direction` of `in` or `out`. School Admins link each terminal person code to an employee in Biometric devices → Staff mappings before processing staff punches. Unknown people and conflicts are recorded for review, and the bridge never replaces manual or QR attendance. The bridge accepts normalized events. Vendor connectivity, physical hardware validation, and student biometric workflows require separate integration work.

Applicant status requires access to the email supplied on the application. Configure SMTP for real access codes. Phone-only applicants can continue through the school office. Support attachments accept PDF, JPEG and PNG files up to 2 MB and use ticket-scoped authenticated downloads.

Bank statement imports use a normalized UTF-8 CSV with the header `reference,amount`. Amounts are positive PKR credits with up to two decimal places. Upload at Finance → Reconciliation → Import bank statement, review the preview, then confirm exact matches. Unmatched or ambiguous items stay available for manual review. Imports match existing completed online or bank payments and never create payments.

Automatic student profile retention is off until a School Admin enables it under Settings & security. Use the student profile to place or remove a hold. The authenticated notifications cron processes up to 250 eligible archived profiles per run. It removes identifying fields on the student profile and detaches account and guardian links, preserving academic and finance rows, admission identifiers and the audit trail. Linked accounts, guardian records, source documents and prior encrypted backups have their own lifecycle and are outside this worker. Apply migration 0030 before enabling.

Urdu workspace settings apply to the shared navigation, standard page headings, language preferences and bank import controls. English remains the fallback for untranslated workflow text. The school’s direction setting can override automatic right-to-left layout. Payroll and platform billing record verified or manually confirmed accounting outcomes within their existing role workflows.

Production migration order keeps the existing main history through 0020 and installs the audit features as 0021–0030. Each migration is recorded once in `schema_migrations`. Encrypted snapshots made with the older migration catalog require the matching pre-merge worker for recovery.
