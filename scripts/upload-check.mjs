// Follows one invented document through the malware scan on the real website, as the accountant of the synthetic monitoring school:
// closed while it waits, open and unchanged after the scan, and never open to anybody else. It waits for a scan; it doesn't make one.
//   Actions, Monitor, Run workflow, "uploads"  (.github/workflows/monitor.yml)
import { createHash, randomUUID } from "node:crypto";
import { Failure, freshPassword, hiddenFields, signIn, visitor } from "./monitor-visitor.mjs";

const config = { url: (process.env.APP_URL ?? "").replace(/\/$/, ""), timeout: 30_000 }, minutes = Number(process.env.UPLOAD_CHECK_MINUTES) || 25, pause = Number(process.env.UPLOAD_CHECK_PAUSE_MS) || 15_000;
if (!config.url) throw new Error("Set APP_URL");
const sha = (v) => createHash("sha256").update(v).digest("hex"), say = (event, more = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...more }));
const must = (ok, what) => { if (!ok) throw new Failure(what); };

const password = process.env.MONITOR_PASSWORD || await freshPassword(config);
const sender = await signIn(config, "accountant", password), other = await signIn(config, "parent", password), nobody = visitor(config);
const file = Buffer.from(`%PDF-1.4\n% Invented document for the upload check ${randomUUID()}\n%%EOF`);
const page = await sender("/support/new"), form = page.text.match(/<form(?:(?!<\/form>)[\s\S])*name="attachment"[\s\S]*?<\/form>/)?.[0];
must(form, "the support form is missing");
const body = hiddenFields(form);
for (const [k, v] of Object.entries({ category: "general", priority: "low", subject: "Automatic upload check", body: "Sent by the monitoring workflow. It needs no answer." })) body.set(k, v);
body.set("attachment", new Blob([file], { type: "application/pdf" }), "upload-check.pdf");
const ticket = await sender("/support/new", { method: "POST", body, headers: { origin: new URL(config.url).origin } });
const address = ticket.path.match(/^\/support\/(\d+)$/) && ticket.text.match(/Pending scan/) && ticket.path;
must(address, `the document was not taken (${ticket.status} ${ticket.path.replace(/\d+/g, "N")})`);
const started = Date.now();
say("upload.pending");

/** The page shows a link to a file only when it is clean. */
for (;;) {
  const now = await sender(address), link = now.text.match(new RegExp(`${address}/files/\\d+`))?.[0];
  if (link) {
    const got = await sender(link, { raw: true });
    must(got.status === 200 && sha(got.bytes) === sha(file), `the clean document did not open unchanged (${got.status})`);
    must((await other(link)).status === 404, "another person of the school could open it");
    must((await nobody(link)).status === 404, "somebody without an account could open it");
    say("upload.clean", { waited_seconds: Math.round((Date.now() - started) / 1000), sha256_equal: true, others: "refused" });
    break;
  }
  must(!/Blocked|Scan failed/.test(now.text), "the scan refused an invented, harmless document");
  must(Date.now() - started < minutes * 60_000, `still waiting after ${minutes} minutes: no scan came by`);
  await new Promise((r) => setTimeout(r, pause));
}
