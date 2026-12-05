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
- **SMS / WhatsApp / email** are recorded as delivered notification jobs.
- **Sign-in emails** (two-step codes, password reset and invite links) are shown on screen until SMTP is set up (see below).
- **Bus GPS** is simulated from the trip's start time along the route's stops.

## Academic calendar and teacher cover

- **Academic calendar** (`/calendar`, every school role): term dates, holidays, exams, parent-teacher meetings, staff meetings and events, with a month grid and an upcoming list. The school admin adds, edits and deletes dates, chooses who sees each one (everyone, staff, teachers only, parents or students) and can notify them. "Add standard dates" fills in term start and end plus Pakistan's fixed national holidays.
- **Cover & substitutes** (`/cover`, school admin and coordinators with staff access): when HR approves a teacher's leave, the admin and those coordinators get an "Arrange cover" notification. The planner lists every lesson the absent teacher would teach that day and suggests free teachers, same subject first and then whoever has covered least this week. Assign one by one or auto-assign all; the substitute is notified and sees the lesson on their dashboard. Holidays on the calendar need no cover.
- **Teachers-only announcements**: announcements can target teachers only, in addition to everyone, staff, parents or students.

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
- Without email set up, sign-in codes and reset links are shown on screen only for the public demo accounts (`DEMO_EMAIL_DOMAINS`, default `cedar.edu.pk,beacon.edu.pk,schoolpay.pk`). Every other account needs real email, an authenticator app or a backup code.
- The built-in payment provider page is a simulator. Before taking real payments, set `PAYMENTS_LIVE=1` so only the provider's signed webhook can confirm a payment.
- Local test servers can set `RATE_LIMITS=off` so the test suite can sign in many times from the same machine.
- Real email: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (and optionally `MAIL_FROM`, `APP_URL`). A Gmail account with an App password works.

## Team
- M. Zain Khan (66157)
- Sameer Abdullah (64860)
