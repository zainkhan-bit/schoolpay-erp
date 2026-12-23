# Monitoring and downtime alerts

Three layers, from the simplest to the most detailed.

| Layer | Watches | Works while SchoolPay is down |
| --- | --- | --- |
| **Uptime monitor** on `GET /api/health` (any service, every minute) | Hosting, app and database | yes |
| **`scripts/monitor.mjs`**, run by GitHub Actions or by any machine with `--every 60` | The above, signing in, three pages, scheduled jobs, backlogs, backups, errors, database load | yes |
| **Platform, Audit & health** in the app | The same internal checks and the latest failed requests | no |

## The health address

`/api/health` answers `200 {"status":"ok","db":"ok","jobs":"ok"}`. The database gets **3 seconds**; after that, or when it can't be reached, the answer is
`503 {"status":"down","db":"timeout"}` or `"unreachable"`. `"jobs":"late"` with status 200 means a scheduled job stopped. It says nothing else, because everybody can read it.

## What the monitor checks

* **Sign-in** through the real form as a parent and as an accountant of a synthetic school.
* **Pages**: parent fees, results, accountant reconciliation. The page must show the synthetic student's own words. A trip back to sign-in, an error screen or a missing part is a failure even with status 200.
* **Internal checks** from `/api/monitor` (with `MONITOR_SECRET`, or as this repository's Monitor workflow):

| Check | Alert when |
| --- | --- |
| Payment rechecks, messages, subscriptions | No good run for 30 minutes, 26 hours, 26 hours |
| Payment attempts overdue, message backlog | Something has waited more than 30 minutes |
| Failed pages and actions | 5 errors in 15 minutes, or more than 2% of requests answered with an error |
| Response time | 95% of answers take longer than 3 seconds |
| Database connections, long-running work | 80% of connections in use; one statement running for 30 seconds |
| Backup or restore failed | The latest one of a school failed |
| Second copy of backups | A backup has no copy in the second place |
| Backup missed, restore drill due | A running school has no verified backup from the last 26 hours, no drill in 100 days. Expected from the first verified backup on |
| Upload scanning | Files wait too long, or scans have failed for good ([UPLOAD_SCANNING.md](UPLOAD_SCANNING.md)) |
| School isolation | The website's database role can bypass it |

A failed check is tried once more after 10 seconds before it counts. While SchoolPay is down, only that is reported.

## Alerts

An alert is an **issue in this repository** with the label `monitoring`. GitHub mails it to everyone who watches the repository. It has the route or job, environment, start time
and a reference. The open issue is the memory: a problem that lasts makes no second one. When the check passes again, the monitor writes how long it took and closes it.
`ALERT_WEBHOOK_URL` also sends each alert and recovery to Slack, Discord or a compatible channel. **The repository is public, and so are these issues.** They contain no school data.
If downtime should not be public, run the monitor on another machine without `GITHUB_TOKEN`: it then keeps its memory in `MONITOR_STATE_FILE` and uses only the webhook.
An alert that can't be delivered makes the workflow run fail, which GitHub also reports.

## Finding the cause

1. Take the **reference** from the alert, or the one the person sees on the error screen.
2. Platform, Audit & health lists the latest failures with the same reference, the route pattern and the error's name and code.
3. In the server log search for the reference: `{"event":"request.failed","digest":…,"request_id":…,"route":…,"source":…}`. Every answer carries `x-request-id`.

Error messages, addresses with ids, form contents, names and cookies are never recorded, so the message itself has to be found by repeating the step in staging. Failed requests are kept 30 days, counts 14 days.

## Switching it on

On GitHub it needs **no secret**. GitHub signs a statement about each run, and SchoolPay accepts it only from `monitor.yml` on the main branch of this repository (`src/lib/github-token.ts`).
The passwords of the two synthetic accounts are made new for each round and stored nowhere.

1. Release migrations 0044 and 0051.
2. Create the synthetic school once: `npm run monitor:setup` with the owner's connection, or `scripts/monitor-setup.sql` in the SQL editor. It holds one invented student. Its addresses end in `.invalid` and can receive nothing.
3. *Actions, Monitor, Run workflow, pages*: a green run. Then break something **in staging** and wait for the alert.
4. **Start it on time.** GitHub's own schedule was hours late here (on 23 December 2026: one start in 12 hours instead of 144). The scheduler in the database can start it every 5 minutes. Create a fine-grained token under *GitHub, Settings, Developer settings*: only this repository, only the permission *Actions: read and write*. Store it with the last lines of `scripts/supabase-scheduler.sql`. Renew it before it expires.
5. Add an uptime service on `/api/health` every minute with an alert by phone or email. It is the only layer that depends on neither GitHub nor Supabase.
6. Optional: the secret `ALERT_WEBHOOK_URL` for Slack or Discord.

A monitor on a machine of your own uses `MONITOR_SECRET` (also set on the website) and `MONITOR_PASSWORD` (give the same one to `monitor:setup`), at least 20 random characters each.

*Run workflow, uploads* sends one invented document through the malware scan of the real website: closed while it waits, open and unchanged after the scan, refused to anybody else.

## Limits

* Response times and request counts come from Node's own HTTP server, so they are complete for the cluster (`npm run start:cluster`). **On Vercel none arrive** (checked on 23 December 2026), so the error share and the response time say nothing there; use Vercel's Observability. The page checks and stored errors don't depend on it.
* Detection takes at most one interval plus about 10 seconds for the second try and the timeout of 15 seconds.
