# Capacity, limits and load tests

## The way of a request

| Step | On Vercel (live) | On your own machine (`npm run start:cluster`) |
| --- | --- | --- |
| 1. Door | Vercel's network ends HTTPS and picks a function instance | Your reverse proxy ends HTTPS. Node's cluster gives each connection to a worker |
| 2. App | Next.js functions in Mumbai (`bom1` in `vercel.json`). Instances start and stop by themselves | One worker per CPU core (`WEB_CONCURRENCY`) |
| 3. Database | Supabase's transaction pooler (port 6543), then PostgreSQL in Mumbai | PostgreSQL directly |

Nothing that has to last is kept in an app process. Sessions, rate limits, payment attempts, jobs and quarantined files are rows in the database, so any instance can answer any request.
Jobs and payment callbacks may run in several instances at once: each row is claimed with a lock, and receipts and provider events are unique.

**In the repository:** region, scheduled jobs, pool size, time limits, the cluster and its worker replacement.
**On the hosting platform, checked read-only on 22 December 2026:** Supabase runs PostgreSQL 17 in Mumbai on the *Free* plan: 60 connections, 200 pooler clients, up to 0.5 GB memory, 500 MB database (53 MB used).
**Not verified:** Vercel's plan, instance limit and Fluid Compute setting. Look in the dashboard. Functions in more than one region need Vercel Pro; the database is in one region anyway.
**Set by Vercel:** a request or answer of at most 4.5 MB, and at most 300 seconds per function on Hobby.

## Connection budget

| Who | Connections |
| --- | --- |
| One Vercel instance | 5 (`DB_POOL_MAX`), closed after 5 idle seconds |
| One cluster | 9 for all workers together (`DB_POOL_BUDGET`), 3 to 10 each |
| Scheduled jobs | none of their own: they are requests to the website |
| Backup worker, scan worker, monitor setup | 1 or 2 each, directly |

With 200 pooler clients, 40 busy Vercel instances fit (40 × 5). Alerts start at 80% of the database's connections. For more, raise the Supabase compute size first and `DB_POOL_MAX` last.

| Limit | Value | Setting |
| --- | --- | --- |
| One statement on a page | 15 s | `DB_STATEMENT_MS` |
| One statement in a job or export | 50 s | |
| Waiting for a lock | 10 s | |
| Waiting for a free connection | 8 s | `DB_WAIT_MS` |
| Exports and batch work per process | 2 at once, 20 waiting for up to 15 s | `HEAVY_AT_ONCE` |

## When it is busy

* A page that gets no connection in time says "SchoolPay is very busy" with a button to try again. It doesn't hang.
* Exports, PDFs, invoice runs and imports share two places per process, so registers and fee collection keep connections. A 23rd export at the same time is told to try later.
* A payment keeps its form token. Pressing again, or sending the request again after a fault, gives the same receipt.
* A provider's callback that finds no room gets `503` and is sent again by the provider. The attempt stays pending, and the recheck job asks the provider as well.

## What happens when a part fails

`e2e/multi-instance.spec.ts` stops a worker under traffic. A new one answered after 0.4 to 1.9 seconds and sessions went on. Of 340 to 786 requests, 2 to 5 failed: those the dying worker had in hand.
Ten repeats of one payment posted once. After a lock on the whole database was released, the site answered within 0.1 seconds.

**This covers the loss of one worker on one machine.** Loss of the machine, the database host or the region was not tested. On Vercel, instances are replaced by Vercel. The database has one host, and losing it means a restore ([RELEASES_AND_RECOVERY.md](RELEASES_AND_RECOVERY.md)).

## Load tests

```
npm run build:e2e
DATABASE_URL=<owner, local, empty> npm run db:migrate          # then db:seed and scripts/load-seed.mjs [schools=10] [students=810]
DATABASE_URL=<schoolpay_app, local> PORT=3200 WEB_CONCURRENCY=3 RATE_LIMITS=off npm run start:cluster
DATABASE_URL=<owner, local> npm run load-test -- <attendance|fees|results|mixed> <sessions> <seconds> <seconds between clicks> <arrival seconds>
```

Each session is a different person who opens a page, waits, and does the next thing. Teachers save a whole register, cashiers take a payment (one in five presses twice), parents read, and in *mixed* office staff export lists while the scheduled jobs run.
Afterwards the script compares every register and every payment with the database. It refuses to run against anything but this computer.

**A run passes when** 95% of reads take at most 2 s, 95% of writes at most 3 s, fewer than 1% fail, and at most 80% of the connections are used. It stops when 10% fail. These were fixed before the first run.

### Measured on 22 December 2026

One computer with 4 cores and 15 GB, shared by 3 app workers, PostgreSQL 16 (97 usable connections) and the load script.
Data: 10 invented schools plus the demo school, **9,348 students**, 52,344 invoices, 43,893 payments, 532,141 attendance marks, 68,568 exam marks (213 MB).

Everybody clicks **every 3 seconds** and arrives within 10 seconds. Times are p50 / p95 in milliseconds.

| Sessions | Attendance morning | Fee due day | Results day (reads only) | Mixed |
| --- | --- | --- | --- | --- |
| 10 | 3/s · read 41/117 · write 62/111 | 3/s · 25/55 · 22/50 | 2/s · 28/55 | 3/s · 30/44 · 29/62 |
| 50 | 14/s · 36/62 · 66/129 | 12/s · 30/73 · 19/34 | 13/s · 26/47 | 12/s · 30/50 · 30/67 |
| 100 | 26/s · 43/128 · 76/192 | 25/s · 36/110 · 23/46 | 26/s · 26/49 | 25/s · 28/57 · 23/79 |
| 200 | 50/s · 61/231 · 110/462 | 49/s · 29/82 · 19/73 | 51/s · 46/193 | 47/s · 34/111 · 47/238 |
| **300** | **64/s · 680/1134 · 1743/2628** | **69/s · 70/609 · 35/357** | **73/s · 106/804** | **71/s · 83/554 · 89/1025** |
| 500 | *failed*: 65/s · 2661/4045 · 8291/9254 | *failed*: 87/s · 1372/2458 · 878/1807 | *failed*: 87/s · 1595/2726 | *failed*: 83/s · 1462/2258 · 1226/4972 |

| Other runs | Result |
| --- | --- |
| 500 sessions, a click every **10 seconds** | All four passed: 35 to 42/s, reads p95 56 to 136 ms, writes p95 32 to 261 ms |
| Sustained: 300 sessions, mixed, 100 seconds | Passed: 91/s, reads 79/393, writes 56/306, CPU 74%, memory steady near 490 MB per worker |
| Spike: 500 sessions within 1 second | Over the limits (reads p95 4.7 s, writes 4.9 s), no failed request. The next run with 100 sessions was normal again |

No request failed in any run of this table, at most 34 of 97 connections were used, no message was left waiting, and every register, invoice balance and payment was right, with no double entries.

**The highest load that met the limits: 300 active people clicking every 3 seconds, or 500 clicking every 10 seconds.** That is about 70 to 90 requests per second.

**First bottleneck.** With 200 teachers, the attendance page failed the limits (reads p95 3.0 s): one query ran two permission functions for every section of the school, 62 ms each time. It now finds the few possible sections first. The same run afterwards: reads p95 231 ms, writes 462 ms.
The next limit is the processor, shared here by the app, the database and the load script. More workers or connections didn't help on 4 cores.

### 100 schools, measured on 23 December 2026

The same computer, 100 invented schools with **21,248 students**, 1.2 million attendance marks and isolation on. The answers to "whose child is this" and "who has this class today" were planned again by PostgreSQL in every statement. Migration 0050 keeps the plans. Same data and same load, reads and writes as p50 / p95 in milliseconds:

| Mixed and attendance | Before 0050 | After 0050 |
| --- | --- | --- |
| Mixed, 200 sessions | 84/535 · 100/1150 | 37/197 · 38/269 |
| Mixed, 300 sessions | *failed*: 302/1473 · 655/3452 | 127/1026 · 370/2510 |
| Attendance morning, 300 sessions | 283/1005 · 802/2752 | 89/629 · 135/1108 |

With 0050 and 300 sessions, fee due day gave 44/532 · 29/419 and results day 47/360. No request failed and every register and payment was right.
What is left is mostly the app rendering pages, so the next step up is more app instances.

### Production-like staging, measured on 23 December 2026

The database ran in Supabase's own image of the same version as live (**PostgreSQL 17.12**), with live's 60 connections and `shared_buffers` 224 MB, limited to **2 processors and 512 MB**, the size of Supabase's free plan. Beside it on the same 4-core computer: 3 app workers and the load script. School isolation was on.
Data: 13 invented schools (live has 13) plus the demo schools, **11,778 students**, 66,924 invoices, 677,941 attendance marks, 201 MB. Live is at 56 MB. A click every 3 seconds, everybody there within 8 seconds. Reads and writes are p95 in milliseconds.

| Mixed, sessions | Requests/s | Reads | Writes | Connections | |
| --- | --- | --- | --- | --- | --- |
| 50 | 13 | 53 | 78 | 27 of 57 | passed (1 GB, 30 app connections) |
| 100 | 25 | 50 | 85 | 32 of 57 | passed (same) |
| 200 | 51 | 191 | 214 | 16 of 57 | passed |
| 300 | 74 | 253 | 540 | 16 of 57 | passed |
| **400** | **96** | **308** | **500** | 16 of 57 | **passed** |
| 400 for 3 minutes | 124 | 240 | 244 | 16 of 57 | passed, 1,155 payments and 140 registers right |
| 500 | 84 | 2190 | 5089 | 16 of 57 | *failed*: no errors, but too slow |

At 400 sessions, attendance morning (439 / 1103), fee due day (236 / 161) and results day (585) passed as well. At 500, fee due day and results day passed and attendance morning failed (1953 / 4165). No request failed and all data was right in every one of these runs.

**Spike.** On top of 100 people collecting fees, 500 parents arrived within 2 seconds and clicked every second. Reads went up to several seconds, nothing failed, 167 payments were right. The pages were back under 2 seconds about 3 seconds after the last click of the spike, and normal (50 ms) one or two seconds later.

**Why 500 fails.** The processor: three app workers, the database and the load script used all 4 cores. No statement was slow. Asking for the attendance checks in parallel made no difference, so it was not kept.

**More connections were the danger, not the help.** With 10 connections per worker (30), the 512 MB database ran out of memory at 300 sessions and restarted twice; with 1 GB it survived, but 400 sessions were three times slower than with 12. Every connection keeps about 20 MB of its own. `npm run start:cluster` therefore shares only a few connections among its workers (`DB_POOL_BUDGET`): 12 after this run, 9 since the one below.
On Vercel each instance takes up to 5, so the number of instances decides. Connect through Supabase's transaction pooler (port 6543), which holds the number of real connections down.

**Run again on 24 December 2026**, same data, release 124d748, exports, jobs and double presses included:

| 512 MB database | Sessions | Requests/s | Reads | Writes | |
| --- | --- | --- | --- | --- | --- |
| 12 connections, mixed for 158 s | 400 | 123 | 361 | 716 | passed |
| 12, attendance / fees / results | 400 | 94 / 95 / 100 | 1069 / 406 / 276 | 1981 / 271 / none | passed |
| 12, mixed | 500 | | | | *failed*: the database ran out of memory and restarted |
| **9, mixed for 157 s** | **400** | **121** | **659** | **1931** | **passed**, 959 payments and 140 registers right |
| 9, attendance | 400 | 102 | 510 | 1627 | passed, 280 registers right |
| 9, mixed | 500 | 97 | 2073 | 4059 | *failed*: too slow, no errors, no restart |

A connection grows to 23 MB within a minute, because it remembers the plans of its statements. 12 of them, 224 MB of shared buffers and the rest fill 512 MB to the edge, and the first attendance run right after the data was loaded did end in a restart. 9 leave about 70 MB free. Turning off PostgreSQL's JIT changed nothing.

**Vercel allows load tests only on its Enterprise plan, after asking** ([policy](https://vercel.com/kb/guide/what-s-vercel-s-policy-regarding-load-testing-deployments)). A staging project on Hobby or Pro can be used to try a release, not for this test.

**This is still not the live system.** Vercel's instances, the network between Vercel and Supabase and Supabase's shared processor were not part of it.

### Everything together

`node scripts/combined-rehearsal.mjs` runs the real cluster, monitor and load test on one local copy; only GitHub is a stand-in. 200 mixed sessions for 80 seconds, and after 20 seconds the results page was broken on purpose:

| | Result on 22 December 2026 |
| --- | --- |
| Alert | One, 13.9 s after the page broke, with a round every 5 s (10 s of that is the second try). `/api/health` stayed 200 |
| Recovery | Reported 9.7 s after the repair |
| Failed requests | 175 of about 4,800: only the results page and the student list, which reads the same column. The alert for the error rate stays open until 15 minutes have passed |
| Everything else | 60/s, reads p95 336 ms, writes p95 585 ms |
| Books | 70 registers and 242 payments right, no wrong invoice, no repeated receipt, nothing in another school |

In production the monitor runs every 5 minutes, so an alert can take that much longer. The uptime service on `/api/health` is faster for a full outage.

**What these numbers don't say.** They hold for this computer and this data. The live site has more app instances and a shared database processor, so its own capacity is still unknown.
Watch the first busy days in Supabase's reports (memory, connections, processor) before promising a number. Never run the script against the live site.
