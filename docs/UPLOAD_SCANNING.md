# Malware scanning of uploads

Admission documents, support attachments, payment proofs and Excel imports wait in quarantine until a scanner has called them clean.

| State | Meaning | Who can open the file |
| --- | --- | --- |
| **Pending scan** | Waiting for the scanner, or for the next try | nobody |
| **Clean** | The scanner answered `OK` | the people who may see the record |
| **Blocked** | The scanner found something. The school office and the sender are told | nobody |
| **Scan failed** | 8 tries in about 17 hours gave no usable answer, or no scanner asked for the file for 2 days | nobody, until another scan is clean |

The checks from before stay: PDF, JPG or PNG by content and not by name, up to 2 MB each. New: everything sent in one form is at most **4 MB** (Excel imports too), because Vercel refuses requests over 4.5 MB before SchoolPay sees them.

## How it is enforced

* `uploads` holds the record, `upload_files` the bytes. A database trigger moves the bytes there from the three document tables, so no code path can skip it.
* The website's database role can add a file but reads it only when its record is clean, belongs to the same school and is visible to that person. It can't mark a file clean itself.
* A download checks the school, the role and the record first, then the state: `423` while pending or failed, `403` when blocked, `410` when removed.
* No answer, an error or an unknown answer never counts as clean.

## The scanner

Any ClamAV `clamd`. Three ways to connect it; use one.

**A worker next to ClamAV (for Vercel).** The website never talks to the scanner and ClamAV needs no open port. ClamAV needs about 2 GB of memory. On the machine that also runs the backup worker:

```
apt install clamav-daemon clamav-freshclam          # freshclam keeps the signatures current
# /etc/clamav/clamd.conf:  TCPSocket 3310  and  TCPAddr 127.0.0.1
DATABASE_URL=<schoolpay_app connection> DB_SCHEMA=schoolpay CLAMD_HOST=127.0.0.1 npm run scan:work -- --every 30
```

Start it as a service that restarts by itself. Several workers can run at once: each file goes to one of them. A file is opened within about half a minute.

**On GitHub, without a machine.** `.github/workflows/scan-uploads.yml` starts ClamAV for a few minutes, waits until it uses the signatures it has just downloaded (`scripts/fresh-signatures.sh`), scans what is waiting and stops. If the download fails and the signatures at hand are over 7 days old, nothing is scanned: the files stay closed and the next run tries again. It needs no secret: the runner fetches one file at a time from `/api/scan` and brings back the result, and SchoolPay lets in only this workflow on the main branch, proved by GitHub's signature. It has no access to the database. Only counts reach the log. Try it with *Actions, Scan uploads, Run workflow*; stop it with the repository variable `SCAN_UPLOADS` = `0`. GitHub's own schedule can be hours late, so let the scheduler in the database start it every 10 minutes ([MONITORING.md](MONITORING.md), step 4); a file then opens within about 15 minutes. Without that, expect hours and a "late" alert. It is free for a public repository; a private one uses up its free minutes in days at this pace.

**Straight from the website (self-hosted).** Set `CLAMD_HOST`, and optionally `CLAMD_PORT` (3310) and `CLAMD_TIMEOUT_MS` (20000), for the website. Files are scanned right after the upload, and `/api/cron/uploads` every 5 minutes repeats failed scans and cleans up. `clamd` has no password and no encryption: only use a private network.

**Without a scanner every upload stays closed.** Set the scanner up before releasing migration 0045. Documents stored earlier also wait for their first scan.

## For the school office

*System & Configuration, Upload safety* lists every upload. **Scan again** starts a new round of tries for a failed file. **Remove** deletes a blocked or failed file; its record stays. A blocked file can't be released: ask the sender for a clean copy.

## Retention

Blocked and failed files: bytes deleted after 30 days. A spreadsheet nobody continued with: 7 days, and at once when the import has read it. A document whose record was deleted: a day. The record (name, size, checksum, result) stays. Blocked files are not carried into backups.

## Monitoring

Alerts: the scan job is silent for 30 minutes, a file has waited more than 30 minutes, a file could not be scanned. A blocked file is no alert.

## What it does not do

A scan finds known malware. A password-protected PDF can't be looked into and passes. Logos and letterheads (images shown on pages) and bank statement CSVs, which are read as text and never stored, are not scanned.

## Rolling back

The release before 0045 works with this schema: uploads still go into quarantine. It can't show documents though, and answers with an empty file, until 0045's release is back.
