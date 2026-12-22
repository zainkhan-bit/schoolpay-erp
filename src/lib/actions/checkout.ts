"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit, requireSchoolUser } from "../auth";
import { checkoutOptions, FAMILY, feesPath, payerAttempt, payerInvoice } from "../checkout";
import { sql } from "../db";
import { demoCheckoutEnabled, payableInvoice, payableRange } from "../fees-core";
import { gatewayForAttempt, toMinorUnits, type Checkout } from "../gateways";
import { demoGateway } from "../gateways/demo";
import { appUrl } from "../mailer";
import { applyReport, recheckAttempt } from "../online-payments";
import { rateLimit } from "../rate-limit";
import { getSetting } from "../settings";

const family = () => requireSchoolUser([...FAMILY]);
const MINUTES = 30;

/**
 * Creates the attempt, or returns to the one already open. The invoice row is locked while deciding, and the database allows
 * one open gateway attempt per invoice, so double clicks, two tabs or two parents can't start two charges for the same bill.
 */
export async function startCheckout(invoiceNo: string, form: FormData) {
  const user = await family();
  const fees = feesPath(user), back = `${fees}/pay/${encodeURIComponent(invoiceNo)}`;
  const inv = await payerInvoice(user, invoiceNo);
  if (!inv || !payableInvoice(inv)) redirect(`${fees}?error=invoice`);
  if (!(await rateLimit(`checkout:${user.id}`, 20, 900))) redirect(`${back}?error=busy`);
  const { options } = await checkoutOptions(user.schoolId);
  if (!options.length) redirect(`${back}?error=unavailable`);
  const option = options.find((o) => o.value === String(form.get("gateway") ?? ""));
  if (!option) redirect(`${back}?error=gateway`);
  const { gateway, method } = option, demo = gateway.mode === "demo";
  const mobile = String(form.get("mobile") ?? "").trim();
  if (gateway.needsMobile && !/^03\d{9}$/.test(mobile)) redirect(`${back}?error=wallet`);
  const wanted = toMinorUnits(form.get("amount")), rules = await getSetting(user.schoolId, "fees");

  // An attempt whose time has run out is settled with the provider first, so it neither blocks the invoice nor is forgotten.
  const [stale] = demo ? [] : await sql<{ id: string }[]>`select id from payment_intents where invoice_id = ${inv.id} and mode <> 'demo' and status in ('created','processing') and expires_at < now()`;
  if (stale) await recheckAttempt(stale.id, { force: true });

  const result = await sql.begin(async (tx) => {
    const [now] = await tx<{ status: string; balance: number }[]>`select status, (amount - discount + fine - paid) as balance from invoices where id = ${inv.id} for update`;
    if (!payableInvoice(now)) return { error: "paid" };
    const { min, max } = payableRange(now.balance, rules);
    if (wanted === null || wanted < Math.round(min * 100) || wanted > Math.round(max * 100)) return { error: "amount" };
    const open = await tx<{ id: string; status: string; mine: boolean; same: boolean; unsent: boolean }[]>`
      select id, status, coalesce(created_by = ${user.id}, false) as mine, sent_at is null and status = 'created' as unsent,
        amount = ${wanted / 100} and gateway = ${gateway.provider} and method = ${method} and merchant_id = ${gateway.merchant} and expires_at > now() + interval '5 minutes' as same
      from payment_intents where invoice_id = ${inv.id} and (mode = 'demo') = ${demo} and status in ('created','processing','review')
        and (mode <> 'demo' or (created_by = ${user.id} and status = 'created' and expires_at > now())) order by created_at desc`;
    const reuse = open.find((o) => o.unsent && o.mine && o.same);
    if (reuse) return { id: reuse.id, reused: true };
    const busy = demo ? undefined : open.find((o) => !o.unsent);
    if (busy) return busy.mine ? { pending: busy.id } : { error: "pending" };
    // Never reached the provider, so nothing can be paid on it.
    if (open.length) await tx`update payment_intents set status = 'cancelled' where id in ${tx(open.map((o) => o.id))}`;
    const id = `pi_${randomBytes(12).toString("hex")}`;
    // Easypaisa sends its prompt straight away; a hosted page counts as sent only once the browser is on its way there.
    await tx`insert into payment_intents (id, school_id, invoice_id, amount, gateway, created_by, mode, merchant_id, reference, method, status, expires_at, sent_at, next_check_at)
      values (${id}, ${user.schoolId}, ${inv.id}, ${wanted / 100}, ${gateway.provider}, ${user.id}, ${gateway.mode}, ${gateway.merchant}, ${`SP${randomBytes(9).toString("hex").toUpperCase()}`}, ${method},
        ${gateway.needsMobile ? "processing" : "created"}, now() + make_interval(mins => ${MINUTES}), ${gateway.needsMobile ? sql`now()` : null}, ${gateway.needsMobile ? sql`now() + interval '1 minute'` : null})`;
    return { id, reused: false };
  });
  if ("error" in result) redirect(result.error === "paid" ? `${fees}?error=paid` : `${back}?error=${result.error}`);
  if ("pending" in result) redirect(`${back}/pending?intent=${result.pending}`);
  if (!result.reused) await audit(user, "checkout.started", "invoice", invoiceNo, { amount: wanted! / 100, gateway: gateway.provider, method, mode: gateway.mode });
  if (demo) redirect(`${back}/provider?intent=${result.id}`);
  if (!gateway.needsMobile) redirect(`${back}/go?intent=${result.id}`);

  const [a] = await sql<{ reference: string; expires_at: Date }[]>`select reference, expires_at from payment_intents where id = ${result.id}`;
  // Whatever happens to this request, the prompt may have reached the phone: the inquiry decides, not the answer to this call.
  await gateway.createCheckout({ reference: a.reference, amountMinor: wanted!, invoiceNo, expiresAt: a.expires_at, method, returnUrl: "" }, { mobile, email: user.email }).catch(() => {});
  redirect(`${back}/pending?intent=${result.id}`);
}

/**
 * Hands the browser its signed form for the hosted page and marks the attempt as sent. Asking again before it expires returns
 * the same order: the provider accepts one payment per reference, so reopening the page can't charge twice.
 */
export async function openCheckout(invoiceNo: string, id: string): Promise<Extract<Checkout, { kind: "form" }> | { kind: "status" }> {
  const user = await family();
  if (!(await payerAttempt(user, invoiceNo, id))) return { kind: "status" };
  const [a] = await sql<{ school_id: number; gateway: string; mode: string; merchant_id: string; reference: string; method: string; amount: number; expires_at: Date }[]>`
    update payment_intents set status = 'processing', sent_at = coalesce(sent_at, now()), next_check_at = coalesce(next_check_at, now() + interval '2 minutes')
    where id = ${id} and created_by = ${user.id} and mode <> 'demo' and status in ('created','processing') and expires_at > now() + interval '1 minute'
    returning school_id, gateway, mode, merchant_id, reference, method, amount, expires_at`;
  const { gateway } = a ? gatewayForAttempt(a) : { gateway: null };
  if (!gateway || gateway.needsMobile) return { kind: "status" };
  const checkout = await gateway.createCheckout({
    reference: a.reference, amountMinor: Math.round(a.amount * 100), invoiceNo, expiresAt: a.expires_at, method: a.method,
    returnUrl: `${await appUrl()}/api/payments/return/${gateway.provider.toLowerCase()}/${user.schoolId}`,
  });
  return checkout.kind === "form" ? checkout : { kind: "status" };
}

/** Asks the provider now. Used by the status page's timer; the throttle in recheckAttempt keeps it polite. */
export async function refreshAttempt(invoiceNo: string, id: string) {
  const user = await family();
  if (!(await payerAttempt(user, invoiceNo, id))) return { status: "missing" };
  return { status: (await recheckAttempt(id, { schoolId: user.schoolId })).status };
}

export async function checkAttempt(invoiceNo: string, id: string) {
  const user = await family();
  const a = await payerAttempt(user, invoiceNo, id);
  if (!a) redirect(`${feesPath(user)}?error=session`);
  const r = await recheckAttempt(id, { schoolId: user.schoolId });
  redirect(`${feesPath(user)}/pay/${encodeURIComponent(invoiceNo)}/pending?intent=${id}&checked=${r.problem ? "unreachable" : "1"}`);
}

/** Gives up an open attempt so a new one can start. The provider is asked first; money it confirms later is still accepted. */
export async function cancelAttempt(invoiceNo: string, id: string) {
  const user = await family();
  const fees = feesPath(user), back = `${fees}/pay/${encodeURIComponent(invoiceNo)}`;
  const a = await payerAttempt(user, invoiceNo, id);
  if (!a) redirect(`${fees}?error=session`);
  if (a.mode !== "demo" && a.sent) {
    const r = await recheckAttempt(id, { schoolId: user.schoolId, force: true });
    if (!r.checked) redirect(`${back}/pending?intent=${id}&checked=unreachable`);
    if (r.status !== "processing" && r.status !== "created") redirect(`${back}/pending?intent=${id}`);
  }
  const done = await sql`update payment_intents set status = 'cancelled' where id = ${id} and status in ('created','processing')`;
  if (done.count) await audit(user, "checkout.cancelled", "invoice", invoiceNo, { reference: a.reference, by: "family" });
  redirect(`${back}?cancelled=1`);
}

/** The demo provider page posts back here. It exists only where demo checkout is allowed; real money is never confirmed by a browser. */
export async function completeCheckout(invoiceNo: string, id: string, outcome: "paid" | "failed" | "cancelled") {
  const user = await family();
  const fees = feesPath(user);
  if (!demoCheckoutEnabled()) redirect(`${fees}?error=unavailable`);
  const a = await payerAttempt(user, invoiceNo, id);
  if (!a || a.mode !== "demo") redirect(`${fees}?error=session`);
  // Replayed submit (double click, back button): show the receipt that was already issued.
  if (a.status === "succeeded" && a.receipt_no) redirect(`/receipts/${a.receipt_no}`);
  if (a.status !== "created" || a.expired) redirect(`${fees}?error=session`);
  const report = demoGateway(a.gateway).readNotification({ outcome, reference: a.reference, amountMinor: Math.round(a.amount * 100) });
  if (!report) redirect(`${fees}?error=session`);
  const r = await applyReport(id, report, "simulator");
  revalidatePath(fees);
  if (outcome !== "paid") redirect(`${fees}/pay/${encodeURIComponent(invoiceNo)}?${outcome}=1`);
  if (!r.receipt) redirect(`${fees}?error=paid`);
  redirect(`/receipts/${r.receipt}?new=1`);
}
