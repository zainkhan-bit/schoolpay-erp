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
- **PostgreSQL** (local or Supabase) through `postgres`; every school-owned row carries `school_id`, and Row Level Security is on for every table with no public policies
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

### Supabase
The Supabase project keeps School Pay in its own `schoolpay` schema, so it does not touch other tables in `public`.
Use the **Session pooler** connection string (port 5432) and set:
```bash
DATABASE_URL=postgres://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require
DB_SCHEMA=schoolpay
npm run db:reset    # only if you want to reload the demo data
```

## Tests
```bash
npm run typecheck && npm run lint
npm test                          # unit tests
npm run test:e2e -- --trace off   # end-to-end, needs the demo data loaded
```

## Running in production
```bash
npm run build
npm run start:cluster             # one server process per CPU core on $PORT (default 3000)
npm run load-test -- http://localhost:3000 50 15   # 50 simultaneous users for 15 seconds
```
On Vercel the platform scales instances automatically; with Supabase use the transaction pooler URL (port 6543).

Measured on a 4-core machine with the demo data: about 170 pages per second with 50 simultaneous users (typical page 230 ms), and 200 simultaneous users served with no errors. Single page renders take 8 to 30 ms on the server.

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
   Give sample values (e.g. "Cedar School", "Fee voucher issued", "December fee voucher for Ali: PKR 8,500, due 10 Dec.", "https://schoolpay-erp.vercel.app/parent/fees") and submit. Approval usually takes minutes.
5. In Vercel → Project → Settings → Environment Variables add `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` and `CRON_SECRET` (any long random text), then redeploy. If you named the template differently, also set `WHATSAPP_TEMPLATE` (and `WHATSAPP_TEMPLATE_LANG`).
6. To message any parent (not only test numbers), add your school's own phone number in WhatsApp Manager, verify the business and add a payment method. Meta charges per utility message.

## Sign-in security
- Passwords hashed with bcrypt; 5 wrong passwords lock the account for 15 minutes (a password reset unlocks it); every sign-in event is in the audit log.
- Rate limits (kept in the database, so they hold across servers): sign-in per network and per account, password reset, school registration, online admission, contact forms, school lookup and certificate checks.
- Browser security headers on every page: Content-Security-Policy, HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy.
- Fee challans and receipts are visible only to the school admin, accountants and the student's own family; payslips only to HR, accounts, the admin and the employee.
- Uploaded files are checked by their content, not only their name or type label.
- Two-step verification with three methods: **authenticator app** (Google or Microsoft Authenticator, RFC 6238 codes, set up by QR code), **email code** (6 digits, 10 minutes), and **10 one-time backup codes**.
- Each sign-in challenge allows 5 wrong codes; email codes can be resent once a minute and at most 6 times an hour.
- Password reset links expire in 30 minutes and sign out every device; invites expire in 7 days.
- My account shows signed-in devices, with "Sign out all other devices".
- Without email set up, sign-in codes and reset links are shown on screen only for the public demo accounts (`DEMO_EMAIL_DOMAINS`: in development `cedar.edu.pk,beacon.edu.pk,schoolpay.pk`, in production none unless set). The demo sign-in buttons on /login follow `SHOW_DEMO_ACCOUNTS` the same way, and `npm run db:seed` refuses to wipe a non-local database unless `ALLOW_DEMO_SEED=yes`. Every other account needs real email, an authenticator app or a backup code.
- The built-in payment provider page is a simulator. Before taking real payments, set `PAYMENTS_LIVE=1` so only the provider's signed webhook can confirm a payment.
- Local test servers can set `RATE_LIMITS=off` so the test suite can sign in many times from the same machine.
- Real email: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (and optionally `MAIL_FROM`, `APP_URL`). A Gmail account with an App password works.

## Student IDs, school email and accounts

* Every student gets a permanent **SchoolPay ID** (8 digits with a check digit) at admission. It never changes through
  promotions, re-admission or transfers between SchoolPay schools. Search works by name, admission number or this ID.
* Every account gets an institutional sign-in address: `<ID>@students.<domain>`, `tch00012@staff.<domain>`,
  `parent00012@parents.<domain>` (domain set in **Settings → IDs & school email**, default `<slug>.schoolpay.pk`).
  These are sign-in identities, not mailboxes.
* Sign in with personal email, school email or student ID. Student and parent accounts are created from the student profile
  (or a whole class at once with printable activation slips) and activated by the person choosing their own password.

## Subscriptions and plan limits

Plans set prices, student/staff/campus limits, trial and grace days (Platform → Plans). Limits are enforced on the server.
After the period plus grace ends the school becomes read-only (nothing is deleted) until a renewal invoice is paid.
A daily job (`/api/cron/subscriptions`, needs `CRON_SECRET`) issues renewal invoices, flags overdue ones, expires lapsed
subscriptions and applies school late fees.

## Payment webhooks

With `PAYMENTS_LIVE=1`, online fee payments are confirmed only by `POST /api/payments/webhook/<jazzcash|easypaisa|stripe|bank>`
signed with `x-schoolpay-signature: t=<unix>,v1=<hex HMAC-SHA256("t.body", PAYMENT_WEBHOOK_SECRET_<PROVIDER>)>` and a JSON body
`{ event_id, intent_id, status: "succeeded" | "failed", amount, provider_ref }`. See docs/ARCHITECTURE.md.

## Team
- M. Zain Khan (66157)
- Sameer Abdullah (64860)
