# School data isolation in PostgreSQL

SchoolPay checks the school in the application on every query. PostgreSQL now checks it again: the website signs in as a
restricted role that can only see rows its current transaction has been given. A query that forgets its school filter returns nothing
from another school instead of leaking it.

## How it works

1. Row level security is on for every table (0008). Migration `0039_tenant_isolation.sql` adds the policies.
2. `src/lib/db.ts` opens every statement with a context. The three messages (`begin` with the context, the statement, `commit`) go out
   together, so it costs about one round trip. `sql.begin` sets the context first and then runs the callback.
3. The context is **local to the transaction** (`set_config(..., true)`), so a pooled connection keeps nothing for the next request.
4. For a signed-in request the database works out the school, person and role itself from the hashed session cookie
   (`app_enter_session`). The application never tells it which school to use.
5. No context, an expired session, a disabled account or a suspended school means **no rows and no writes**.

| Scope | Set by | Reaches |
| --- | --- | --- |
| School | the session, or `withSchool(id, fn)` for a job or callback | that school's rows only |
| Family (parent, student) | the session | on top of the school: only their own children, invoices, payments, proofs, marks and attendance. Never the cash book, finance log, exceptions, payroll or staff records |
| Platform | the session of a super admin | tenants, plans, platform billing, accounts, support and the audit log. No students, families, marks or school fees. Tenant counts come from `school_counts()` |
| Auth | `asAuth(fn)` | accounts, sessions, one-time codes |
| Public | `asPublic(fn)` | school and class names, plans, new website requests |
| Worker | `asWorker(fn)` | finds work across schools: subscriptions, queued messages, payment attempts (read only). The work itself then runs with `withSchool` |

A **payment callback** first proves its signature with the keys of the school in its address, or with the platform's signing secret. Then
the stored payment attempt is looked up, and the change runs inside the school that attempt belongs to.

Questions that really need more than one school (is this email taken, does this learner exist, a learner's admission history) go
through small `security definer` functions in 0039 that return the least that answers the question.

Permissions are unchanged. `requireSchoolUser`, `requirePermission` and the page checks still decide what a role may do inside its school.

### What it does not protect against

The policies stop application mistakes. Someone who can run any SQL they like **as `schoolpay_app`** could set the scope themselves, so
the connection string stays a secret and every query stays parameterised.

## Adding a table

Give it a `school_id` (or a policy through its parent), enable row level security, add the `app_school_rows` policy in the same migration and
decide whether families may read it. `e2e/tenant-isolation.spec.ts` fails when a table has no policy, and `test/db/recovery.test.ts` fails when it
has no backup decision.

## Rolling it out

The policies do nothing while the role still has `BYPASSRLS`, so the release and the switch are separate steps, and the switch can be undone at once.

1. **Staging:** apply the migrations, deploy, then `alter role schoolpay_app nobypassrls;`. `/platform/audit` must say that school isolation is enforced (also in `/api/monitor`, key `isolation`).
2. Run `scripts/test-e2e.sh tenant-isolation security` against a disposable copy, then the smoke tests in RELEASES_AND_RECOVERY.md on staging.
3. **Production, with approval:** apply the migrations before the deploy (the code calls functions that 0039 creates). Leave the role as it is.
4. When the release has run normally, make the switch outside school hours: `alter role schoolpay_app nobypassrls;`
5. Check `/api/health` and `/platform/audit`, sign in as one school, one parent and the platform owner, and watch the logs for `row-level security`.
6. **Undo, takes effect at once and needs no deploy:** `alter role schoolpay_app bypassrls;`

The backup worker and `npm run db:migrate` connect as the database owner, not as `schoolpay_app`. With the restricted role the
worker stops with "School was not found".
