# Accounts, recovery and alert addresses

## Three different things

| | What it is | Used for |
| --- | --- | --- |
| **School login ID** | The SchoolPay ID and the school sign-in address (`tch00012@staff.cedar.edu.pk`). Never changes. | Signing in. It is **not** a mailbox: email sent to it goes nowhere. |
| **Personal email** | An address the person added and proved with a link. | Forgot password, sign-in codes, signing in, and alerts if they turn them on. |
| **School mailbox** (optional) | Real email that the school's own provider runs on the school's proved domain. | Alerts only, if the person turns them on. Never recovery: a school can take a mailbox away. |

An address counts only once its owner has opened the link sent to it (table `user_emails`, `verified_at`). `users.email_verified_at` is **not** proof and is no
longer written: it was also set when somebody handed over an invitation link in person.

## Personal email

* My account → Sign-in and personal email. Changing it needs the password. The link works once, for 24 hours, and only for the account and address it was made for.
* The old address stays in use until the new one is proved. Then the old one gets a message, and reset links that were sent to it stop working.
* Limits: one link a minute and 6 an hour for a person, 5 an hour for an address. The page never says that an address belongs to somebody else; its owner gets a message instead.
* Nobody at the school can read or change it. School staff only see whether someone has a verified address.

## Forgotten password

1. **By email.** `/forgot-password` takes a SchoolPay ID, a school sign-in address or a personal email. The link (30 minutes, once) goes to the verified personal email. The answer on the page is the same for every input.
2. **With a guardian.** A parent with a verified email opens the child's page → Help reset password, confirms with their own password, and lets the child scan a code or open a link (15 minutes, once). The child
   chooses the password. Nobody is signed in by the link. The right is checked when the link is made and again when it is used: the child must still be active, in the same family and school, and the school must allow it
   (student profile → Accounts, on by default).
3. **At the school office.** An administrator makes a one-time link on the student's profile or in Users & access, with a reason (24 hours, once). Platform staff can do the same for a school whose only administrator lost access.

All three end every session and keep two-step verification on. The audit history has who, for whom, how and why, never an address, code or link.
Reset emails don't depend on alert settings: they are sent with every alert switched off, for the person or for the school.

## Alerts

* In-app notifications are always on. Personal email, school mailbox and WhatsApp are separate switches in Alert settings; all are off until the person turns them on. Topics apply to both email addresses.
* The school-wide switches (Notifications → Email and WhatsApp alerts) still win.
* The database view `alert_addresses` is the only place that decides who gets email where. Queueing uses it, and it is asked again just before sending, so a late "off" counts. Two switches with one address give one email.
* Emails say that there is something new and link to the portal. Amounts, marks and names stay behind the sign-in. Only school notices keep their title.
* Notifications to a group or one class go to School Pay accounts. Staff see totals, and how many people have no account; never addresses.

## Connecting school mailboxes (optional, per school)

1. The school already has email on its own domain (Google Workspace, Microsoft 365 or another provider). School Pay does not create, read or pay for mailboxes.
2. Settings → IDs & school email: enter the domain, then choose the provider under School mailboxes.
3. Add the shown TXT record (`schoolpay-verification=…`) to the domain and press **Check the record**.
4. Each person adds their mailbox in Alert settings and opens the link sent there. Subdomains such as `students.cedar.edu.pk` count.

Changing the domain makes a new record necessary; until it is found, mailbox alerts stop and everything else goes on.

## Rollout

Migrations `0052` and `0053` must run **before** the new version is deployed: every page reads `user_emails`. The earlier version keeps working on the migrated database, but alert
emails then go only to people with a proved address who have them on.

1. **Look first** (read only, counts without addresses): the queries below.
2. Take a backup (docs/RELEASES_AND_RECOVERY.md).
3. Run the SQL (`npm run db:migrate -- sql --from 0052`, or `npm run db:migrate` as the owner). It changes no sign-in name, password, role or status.
4. Deploy. Check that an existing student ID and staff address sign in, that My account shows both parts, and that `/api/health` is fine.
5. Make sure `SMTP_*`, `MAIL_FROM` and `APP_URL` are set. Without them no confirmation or reset link can be sent; guardian and office recovery still work.
6. Tell the schools: everyone gets a reminder on their home page to verify a personal email. Until then a forgotten password needs a guardian or the office.

**Undo:** deploy the earlier version. The new tables and columns can stay. Alert emails keep going only to proved addresses.

```sql
-- Accounts by how their sign-in address looks. No addresses are shown.
select u.role, count(*) as accounts,
  count(*) filter (where exists (select 1 from user_identities i where i.value = lower(btrim(u.email)))) as school_login_only,
  count(*) filter (where lower(u.email) ~ '\.(invalid|local)$') as placeholder,
  count(*) filter (where u.email_verified_at is not null) as marked_verified_before,
  count(*) filter (where lower(btrim(u.email)) !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') as malformed
from users u where u.status <> 'disabled' group by u.role order by u.role;
-- The same address on more than one account, in another spelling (expected: 0).
select count(*) from (select lower(btrim(email)) from users group by 1 having count(*) > 1) x;
-- After the migration: proved addresses that were taken over, and people who still have to verify one.
-- select count(*) filter (where e.verified_at is not null) as proved, count(*) filter (where e.user_id is null) as to_verify
--   from users u left join user_emails e on e.user_id = u.id and e.kind = 'personal' where u.status = 'active';
```
