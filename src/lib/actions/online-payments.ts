"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { audit, requireSchoolUser } from "../auth";
import { sql } from "../db";
import { GatewayError } from "../gateways";
import { gatewayForAttempt } from "../payment-accounts";
import { confirmTransfer, postRefund, recheckAttempt, refundAttempt, rejectTransfer, resolveException, sendRefund, type Resolution } from "../online-payments";
import { fromMinorUnits, toMinorUnits } from "../gateways/money";
import { transferKey } from "../payment-accounts-core";
import { requirePermission } from "../permissions";
import { rateLimit } from "../rate-limit";
import { safePath } from "../safe-path";
import { getSetting, saveSetting } from "../settings";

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

export async function saveOnlineRules(form: FormData) {
  const user = await settings();
  const partial = form.get("partial") === "on";
  const minimum = z.coerce.number().int().min(1).max(1_000_000).safeParse(form.get("minimum"));
  if (partial && !minimum.success) redirect("/accountant/gateways?error=minimum#rules");
  const fees = await getSetting(user.schoolId, "fees");
  const paymentInstructions = String(form.get("paymentInstructions") ?? "").trim().slice(0, 500);
  await saveSetting(user.schoolId, "fees", { ...fees, onlinePartial: partial, onlineMinimum: minimum.success ? minimum.data : fees.onlineMinimum, paymentInstructions });
  await audit(user, "fees.online_rules_saved", "school", user.schoolId, { partial, minimum: minimum.data, instructions_changed: paymentInstructions !== fees.paymentInstructions }, "warning");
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

// ── Transfers sent by families ─────────────────────────────────────────
/** Confirming a transfer issues a receipt, so it needs the same permission as collecting at the counter. */
async function desk() {
  const user = await requireSchoolUser(["school_admin", "accountant"]);
  await requirePermission(user, "fees.collect");
  return user;
}
const QUEUE = `${RECON}?view=transfers`;

export async function verifyTransfer(id: string, form: FormData) {
  const user = await desk();
  const text = (k: string) => String(form.get(k) ?? "").trim().replace(/\s+/g, " ");
  const minor = toMinorUnits(text("amount")), reference = text("reference"), receivedOn = text("received_on"), seenBalance = Number(text("balance"));
  const fail = (error: string) => redirect(`${QUEUE}&error=${error}`);
  if (!minor) fail("transfer_amount");
  if (transferKey(reference).length < 4 || reference.length > 40) fail("transfer_reference");
  if (form.get("checked") !== "on") fail("transfer_unchecked");
  const [day] = /^\d{4}-\d{2}-\d{2}$/.test(receivedOn) && !Number.isNaN(Date.parse(receivedOn))
    ? await sql<{ ok: boolean }[]>`select ${receivedOn} <= to_char(now() at time zone 'Asia/Karachi', 'YYYY-MM-DD') and ${receivedOn} > to_char(now() - interval '180 days', 'YYYY-MM-DD') as ok` : [];
  if (!day?.ok) fail("transfer_date");
  const r = await confirmTransfer(id, user.schoolId, user.id, { amount: fromMinorUnits(minor!), receivedOn, reference, seenBalance: Number.isFinite(seenBalance) ? seenBalance : -1 });
  if (!r.ok) fail(r.error);
  else redirect(`${QUEUE}&done=${encodeURIComponent(r.receipt ? `Transfer confirmed. Receipt ${r.receipt} was issued.${r.excess ? " The part above the balance is held under Exceptions." : ""}` : "Transfer confirmed. The invoice was already settled, so the money is held under Exceptions.")}`);
}

export async function rejectTransferByStaff(id: string, form: FormData) {
  const user = await desk();
  const reason = String(form.get("reason") ?? "").trim().slice(0, 200);
  if (reason.length < 5) redirect(`${QUEUE}&error=reason`);
  const r = await rejectTransfer(id, user.schoolId, user.id, reason);
  redirect(r.ok ? `${QUEUE}&done=${encodeURIComponent("Transfer rejected. The family was told why.")}` : `${QUEUE}&error=${r.error}`);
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
  const { gateway } = await gatewayForAttempt(a);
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
