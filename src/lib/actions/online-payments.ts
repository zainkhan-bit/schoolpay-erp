"use server";

import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "../auth";
import { sql } from "../db";
import { demoCheckoutEnabled } from "../fees-core";
import { gatewayFor, gatewayForAttempt, GatewayError } from "../gateways";
import { postRefund, recheckAttempt, refundAttempt, resolveException, sendRefund, type Resolution } from "../online-payments";
import { requirePermission } from "../permissions";
import { rateLimit } from "../rate-limit";
import { safePath } from "../safe-path";
import { getSetting, saveSetting } from "../settings";

const PROVIDERS = ["JazzCash", "Easypaisa", "Stripe", "1LINK / bank transfer"] as const;
const RECON = "/accountant/reconciliation";

/** Finance staff who may change what happens to money. */
async function money() {
  const user = await requireSchoolUser(["school_admin", "accountant"]);
  await requirePermission(user, "fees.refund");
  return user;
}
/** Gateway settings decide where families' money goes, so only school administrators change them. */
async function settings() {
  const user = await requireSchoolUser(["school_admin", "accountant"]);
  await requirePermission(user, "settings.manage");
  return user;
}
const withParam = (path: string, query: string) => `${path}${path.includes("?") ? "&" : "?"}${query}`;

// ── Gateway settings ────────────────────────────────────────────────────
/**
 * Switches a provider on or off for families. For JazzCash and Easypaisa the account itself comes from the server's secret
 * storage and is never typed here; a demo gateway keeps its made-up details so local set-ups go on working.
 */
export async function saveGateway(form: FormData) {
  const user = await settings();
  const provider = PROVIDERS.find((p) => p === form.get("provider"));
  if (!provider) redirect("/accountant/gateways?error=provider");
  const at = `/accountant/gateways?provider=${encodeURIComponent(provider)}`, enabled = form.get("enabled") === "on";
  const { gateway } = gatewayFor(user.schoolId, provider);
  if (gateway) {
    const mode = gateway.mode === "live" ? "live" : "test";
    await sql`insert into payment_gateways (school_id, provider, mode, merchant_id, enabled, status, secret_hint, updated_at)
      values (${user.schoolId}, ${provider}, ${mode}, ${gateway.merchant}, ${enabled}, 'not_connected', 'On the server', now())
      on conflict (school_id, provider) do update set mode = excluded.mode, merchant_id = excluded.merchant_id, enabled = excluded.enabled, secret_hint = excluded.secret_hint, updated_at = now(),
        status = case when payment_gateways.merchant_id = excluded.merchant_id and payment_gateways.mode = excluded.mode and payment_gateways.secret_hint = excluded.secret_hint then payment_gateways.status else 'not_connected' end`;
    await audit(user, "gateway.saved", "payment_gateway", provider, { mode, enabled }, mode === "live" ? "warning" : "info");
    redirect(`${at}&saved=1`);
  }
  if (!demoCheckoutEnabled()) {
    // Without a working account the only thing left to do is hide it.
    await sql`update payment_gateways set enabled = false, updated_at = now() where school_id = ${user.schoolId} and provider = ${provider}`;
    redirect(`${at}&error=setup`);
  }
  const d = z.object({ merchant_id: z.string().trim().regex(/^[A-Za-z0-9_-]{4,40}$/), secret: z.string().trim().max(200).optional().default("") }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`${at}&error=${String(d.error.issues[0]?.path[0] ?? "form")}`);
  const [cur] = await sql<{ secret_hint: string }[]>`select secret_hint from payment_gateways where school_id = ${user.schoolId} and provider = ${provider}`;
  if (!d.data.secret && !cur?.secret_hint) redirect(`${at}&error=secret`);
  // Even a demo secret is never stored; a fingerprint shows whether it changed.
  const hint = d.data.secret ? `••••${d.data.secret.slice(-4)} · ${createHash("sha256").update(d.data.secret).digest("hex").slice(0, 8)}` : cur!.secret_hint;
  await sql`insert into payment_gateways (school_id, provider, mode, merchant_id, enabled, status, secret_hint, updated_at)
    values (${user.schoolId}, ${provider}, 'test', ${d.data.merchant_id}, ${enabled}, 'not_connected', ${hint}, now())
    on conflict (school_id, provider) do update set mode = excluded.mode, merchant_id = excluded.merchant_id, enabled = excluded.enabled, secret_hint = excluded.secret_hint, updated_at = now(),
      status = case when payment_gateways.merchant_id = excluded.merchant_id and payment_gateways.secret_hint = excluded.secret_hint then payment_gateways.status else 'not_connected' end`;
  await audit(user, "gateway.saved", "payment_gateway", provider, { mode: "demo", enabled });
  redirect(`${at}&saved=1`);
}

/** Asks the provider whether it accepts this school's account. A demo gateway only rehearses it: IDs starting with "fail" are refused. */
export async function testGateway(provider: string) {
  const user = await settings();
  const at = `/accountant/gateways?provider=${encodeURIComponent(provider)}`;
  if (!PROVIDERS.some((p) => p === provider)) redirect("/accountant/gateways?error=provider");
  if (!(await rateLimit(`gateway-test:${user.schoolId}`, 10, 600))) redirect(`${at}&error=busy`);
  const { gateway } = gatewayFor(user.schoolId, provider);
  let ok: boolean, message: string;
  if (gateway) {
    ({ ok, message } = await gateway.testConnection());
    await sql`insert into payment_gateways (school_id, provider, mode, merchant_id, enabled, status, secret_hint, last_tested_at)
      values (${user.schoolId}, ${provider}, ${gateway.mode === "live" ? "live" : "test"}, ${gateway.merchant}, false, ${ok ? "connected" : "error"}, 'On the server', now())
      on conflict (school_id, provider) do update set mode = excluded.mode, merchant_id = excluded.merchant_id, status = excluded.status, secret_hint = excluded.secret_hint, last_tested_at = now()`;
  } else {
    const [g] = await sql<{ merchant_id: string; secret_hint: string }[]>`select merchant_id, secret_hint from payment_gateways where school_id = ${user.schoolId} and provider = ${provider}`;
    if (!g || !demoCheckoutEnabled()) redirect(`${at}&error=setup`);
    ok = Boolean(g.secret_hint) && !/^fail/i.test(g.merchant_id);
    message = ok ? "Demo connection" : "Demo refusal";
    await sql`update payment_gateways set status = ${ok ? "connected" : "error"}, webhook_verified = ${ok}, last_tested_at = now() where school_id = ${user.schoolId} and provider = ${provider}`;
  }
  await audit(user, ok ? "gateway.test_passed" : "gateway.test_failed", "payment_gateway", provider, { message }, ok ? "info" : "warning");
  redirect(`${at}&${ok ? "tested=1" : `error=test&detail=${encodeURIComponent(message)}`}`);
}

export async function saveOnlineRules(form: FormData) {
  const user = await settings();
  const partial = form.get("partial") === "on";
  const minimum = z.coerce.number().int().min(1).max(1_000_000).safeParse(form.get("minimum"));
  if (partial && !minimum.success) redirect("/accountant/gateways?error=minimum#rules");
  const fees = await getSetting(user.schoolId, "fees");
  await saveSetting(user.schoolId, "fees", { ...fees, onlinePartial: partial, onlineMinimum: minimum.success ? minimum.data : fees.onlineMinimum });
  await audit(user, "fees.online_rules_saved", "school", user.schoolId, { partial, minimum: minimum.data }, "warning");
  redirect("/accountant/gateways?rules=1#rules");
}

// ── Attempts and exceptions ─────────────────────────────────────────────
export async function recheckByStaff(id: string, backTo: string) {
  const user = await money();
  const back = safePath(backTo, RECON);
  if (!(await rateLimit(`recheck:${user.schoolId}`, 120, 600))) redirect(withParam(back, "error=busy"));
  const r = await recheckAttempt(id, { schoolId: user.schoolId, force: true });
  await audit(user, "payment.rechecked", "payment_intent", id, { status: r.status, problem: r.problem });
  redirect(withParam(back, r.checked ? `rechecked=${r.status}` : "error=unreachable"));
}

export async function resolveByStaff(id: number, form: FormData) {
  const user = await money();
  const back = `${RECON}?view=exceptions`;
  const d = z.object({ action: z.enum(["apply", "refund", "post", "reverse", "close"]), reason: z.string().trim().min(5).max(300) }).safeParse(Object.fromEntries(form));
  if (!d.success) redirect(`${back}&error=${d.error.issues[0]?.path[0] === "reason" ? "reason" : "action"}&open=${id}`);
  const r = await resolveException(id, user.schoolId, user.id, d.data.action as Resolution, d.data.reason);
  redirect(r.ok ? `${back}&done=${encodeURIComponent(r.note)}` : `${back}&error=${r.error}&open=${id}`);
}

// ── Refunds after approval ──────────────────────────────────────────────
/** Sends a refund the provider clearly refused once more. An unanswered one is never resent by itself: it may have gone through. */
export async function retryRefund(id: number) {
  const user = await money();
  const [r] = await sql`update refunds set provider_status = 'sending', sent_at = now() where id = ${id} and school_id = ${user.schoolId} and status = 'approved' and provider_status = 'failed' returning id`;
  redirect(`/accountant/refunds?${r ? `refund=${await sendRefund(id, user.schoolId, user.id)}` : "error=changed"}`);
}

/** Asks the provider whether an unanswered refund went through. Its status inquiry only reports refunds of the whole payment. */
export async function checkRefund(id: number) {
  const user = await money();
  const a = await refundAttempt(sql, id);
  const [r] = await sql<{ amount: number; paid: number }[]>`select r.amount, i.amount as paid from refunds r left join payments p on p.id = r.payment_id left join payment_exceptions e on e.id = r.exception_id
    join payment_intents i on i.id = coalesce(e.intent_id, split_part(p.online_key, ':', 1)) where r.id = ${id} and r.school_id = ${user.schoolId} and r.status = 'approved' and r.provider_status in ('unknown','sending')`;
  if (!a || !r) redirect("/accountant/refunds?error=changed");
  const { gateway } = gatewayForAttempt(a);
  const report = await gateway?.checkStatus({ reference: a.reference, amountMinor: Math.round(r.paid * 100) }).catch((e: unknown) => { if (e instanceof GatewayError) return null; throw e; });
  if (!report) redirect("/accountant/refunds?error=unreachable");
  if (report.state !== "refunded" || r.amount < r.paid) redirect("/accountant/refunds?error=not_shown");
  const done = await sql.begin((tx) => postRefund(tx, id, user.schoolId, { userId: user.id }, { ref: report.providerRef, note: "Confirmed by the provider’s status inquiry" }));
  if (done) await audit(user, "refund.confirmed", "refund", id, { by: "status_check", ref: report.providerRef });
  redirect("/accountant/refunds?refund=confirmed");
}

/** Records what the provider's merchant portal shows: the refund's own reference, or that no refund was made. */
export async function confirmRefund(id: number, form: FormData) {
  const user = await money();
  const outcome = form.get("outcome") === "not_refunded" ? "not_refunded" : "refunded";
  const reference = String(form.get("reference") ?? "").trim().slice(0, 80);
  if (outcome === "not_refunded") {
    const done = await sql`update refunds set provider_status = 'failed', provider_note = 'Checked in the provider’s portal: no refund was made' where id = ${id} and school_id = ${user.schoolId} and status = 'approved' and provider_status in ('unknown','sending') returning id`;
    if (done.count) await audit(user, "refund.checked_not_made", "refund", id, {}, "warning");
    redirect(`/accountant/refunds?${done.count ? "refund=failed" : "error=changed"}`);
  }
  if (reference.length < 4) redirect(`/accountant/refunds?error=reference&open=${id}`);
  const done = await sql.begin(async (tx) => {
    const [r] = await tx`select 1 from refunds where id = ${id} and school_id = ${user.schoolId} and status = 'approved' and provider_status in ('manual','unknown','sending','failed') for update`;
    if (!r) return "changed";
    const [used] = await tx`select 1 from refunds where school_id = ${user.schoolId} and id <> ${id} and provider_ref = ${reference}`;
    if (used) return "reference_used";
    await postRefund(tx, id, user.schoolId, { userId: user.id }, { ref: reference, note: "Confirmed by staff in the provider’s portal" });
    return null;
  });
  if (done) redirect(`/accountant/refunds?error=${done}&open=${id}`);
  await audit(user, "refund.confirmed", "refund", id, { by: "staff", ref: reference }, "warning");
  redirect("/accountant/refunds?refund=confirmed");
}

/** Drops an approved refund that never left the school's account. */
export async function cancelRefund(id: number) {
  const user = await money();
  const done = await sql`update refunds set status = 'rejected', provider_note = 'Cancelled before any money was sent' where id = ${id} and school_id = ${user.schoolId} and status = 'approved' and provider_status in ('failed','manual') returning id`;
  if (done.count) await audit(user, "refund.cancelled", "refund", id, {}, "warning");
  redirect(`/accountant/refunds?${done.count ? "refund=rejected" : "error=changed"}`);
}
