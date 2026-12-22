# Monitoring and downtime alerts

Three layers, from the simplest to the most detailed.

| Layer | Watches | Works while SchoolPay is down |
| --- | --- | --- |
| **Uptime monitor** on `GET /api/health` (any service, every minute) | Hosting, app and database | yes |
| **`scripts/monitor.mjs`**, run by GitHub Actions every 5 minutes or by any machine with `--every 60` | The above, signing in, three pages, scheduled jobs, backlogs, backups, errors, database load | yes |
| **Platform, Audit & health** in the app | The same internal checks and the latest failed requests | no |

## The health address

`/api/health` answers `200 {"status":"ok","db":"ok","jobs":"ok"}`. The database gets **3 seconds**; after that, or when it can't be reached, the answer is
`503 {"status":"down","db":"timeout"}` or `"unreachable"`. `"jobs":"late"` with status 200 means a scheduled job stopped. It says nothing else, because everybody can read it.

## What the monitor checks

* **Sign-in** through the real form as a parent and as an accountant of a synthetic school.
* **Pages**: parent fees, results, accountant reconciliation. The page must show the synthetic student's own words. A trip back to sign-in, an error screen or a missing part is a failure even with status 200.
* **Internal checks** from `/api/monitor` (needs `MONITOR_SECRET`):

| Check | Alert when |
| --- | --- |
| Payment rechecks, messages, subscriptions | No good run for 30 minutes, 26 hours, 26 hours |
| Payment attempts overdue, message backlog | Something has waited more than 30 minutes |
| Failed pages and actions | 5 errors in 15 minutes, or more than 2% of requests answered with an error |
| Response time | 95% of answers take longer than 3 seconds |
| Database connections, long-running work | 80% of connections in use; one statement running for 30 seconds |
| Backup or restore failed | The latest one of a school failed |
| Second copy of backups | A backup has no copy in the second place |
| Backup missed, restore drill due | A running school has no verified backup from the last 26 hours, no drill in 100 days. Only with `BACKUPS_EXPECTED=1` |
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

1. Release migration 0044.
2. Choose `MONITOR_SECRET` and `MONITOR_PASSWORD` (`openssl rand -base64 24`, one each).
3. Create the synthetic school: `DATABASE_URL=<owner connection> DB_SCHEMA=schoolpay MONITOR_PASSWORD=… npm run monitor:setup`. It holds one invented student. Its addresses end in `.invalid` and can receive nothing.
4. Vercel: `MONITOR_SECRET`. GitHub, Settings, Secrets and variables, Actions: secrets `MONITOR_SECRET`, `MONITOR_PASSWORD`, optionally `ALERT_WEBHOOK_URL`, and the variable `APP_URL`.
5. Run the workflow *Monitor* once by hand, then break something in staging and wait for the issue.
6. Add an uptime service on `/api/health` every minute with an alert by phone or email. GitHub often starts scheduled runs late and pauses them in quiet repositories.

## Limits

* Response times and request counts come from Node's own HTTP server, so they are complete for the cluster (`npm run start:cluster`). **On Vercel they still have to be verified**; use Vercel's Observability there. The page checks and stored errors don't depend on it.
* Detection takes at most one interval plus about 10 seconds for the second try and the timeout of 15 seconds.
