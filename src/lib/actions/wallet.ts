"use server";

import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { requireSchoolUser } from "../auth";
import { sql } from "../db";
import { OPEN_INVOICE_STATUSES, payableInvoice } from "../fees-core";
import { pkr } from "../format";
import { confirmWallet, walletGateway } from "../wallet-gateways";
import { toMinorUnits } from "../wallet-protocol";

type Order = { intent_id: string; reference: string; amount: string; gateway: string; invoice_id: number };
type User = Awaited<ReturnType<typeof requireSchoolUser>>;

async function verify(user: User, order: Order, customer?: { mobile: string; cnic: string; email: string }) {
  const gateway = walletGateway(user.schoolId, order.gateway);
  const amountMinor = toMinorUnits(order.amount);
  if (!gateway || !amountMinor) return;
  let reference: string | null;
  try {
    reference = await confirmWallet(gateway, { reference: order.reference, amountMinor }, customer);
  } catch {
    return;
  }
  if (!reference) return;

  await sql.begin(async tx => {
    const [invoice] = await tx<{ balance: string; status: string; student_id: number }[]>`
      select (amount - discount + fine - paid)::text as balance, status, student_id from invoices
      where id = ${order.invoice_id} and school_id = ${user.schoolId} for update`;
    const [active] = await tx`select intent_id from live_wallet_orders where intent_id = ${order.intent_id} and status = 'pending' for update`;
    if (!invoice || !active) return;
    await tx`select pg_advisory_xact_lock(hashtextextended(${`${order.gateway}:${reference}`}, 0))`;
    const [duplicate] = await tx`select id from payments where school_id = ${user.schoolId} and gateway = ${order.gateway} and reference = ${reference}`;
    if (duplicate || !payableInvoice({ ...invoice, balance: Number(invoice.balance) }) ||
        amountMinor > (toMinorUnits(invoice.balance) ?? 0)) {
      await tx`update live_wallet_orders set status = 'review', provider_reference = ${reference} where intent_id = ${order.intent_id}`;
      return;
    }
    const [{ n }] = await tx<{ n: number }[]>`select nextval('receipt_no_seq')::int as n`;
    const receipt = `RCPT-${String(n).padStart(6, "0")}`;
    const [payment] = await tx<{ id: number }[]>`
      insert into payments (school_id, invoice_id, student_id, receipt_no, amount, method, reference, status, gateway)
      values (${user.schoolId}, ${order.invoice_id}, ${invoice.student_id}, ${receipt}, ${order.amount}, 'online', ${reference}, 'completed', ${order.gateway}) returning id`;
    await tx`update invoices set paid = paid + ${order.amount}, status = case when paid + ${order.amount} >= amount - discount + fine then 'paid' else 'partial' end where id = ${order.invoice_id}`;
    await tx`insert into cash_book (school_id, entry_date, description, direction, amount, account, ref_type, ref_id)
      values (${user.schoolId}, current_date, ${`Online receipt ${receipt} (${order.gateway})`}, 'in', ${order.amount}, 'bank', 'payment', ${payment.id})`;
    await tx`update payment_intents set status = 'succeeded', payment_id = ${payment.id}, settled_via = 'wallet_inquiry', provider_ref = ${reference} where id = ${order.intent_id}`;
    await tx`update live_wallet_orders set status = 'paid', provider_reference = ${reference} where intent_id = ${order.intent_id}`;
    await tx`insert into notifications (user_id, title, body, link) values (${user.id}, 'Payment received', ${`${pkr(Number(order.amount))} received. Receipt ${receipt}`}, ${`/receipts/${receipt}`})`;
  });
}

export async function startWallet(invoice: string, form: FormData) {
  const user = await requireSchoolUser(["parent"]);
  const back = `/parent/fees/pay/${encodeURIComponent(invoice)}`;
  const provider = String(form.get("gateway") ?? "");
  const mobile = String(form.get("mobile") ?? "").trim();
  const cnic = String(form.get("cnic") ?? "").trim();
  const gateway = walletGateway(user.schoolId, provider);
  if (!gateway) redirect(`${back}?error=gateway`);
  if (!/^03\d{9}$/.test(mobile) || (provider === "JazzCash" && !/^\d{6}$/.test(cnic))) redirect(`${back}?error=wallet`);
  const minor = toMinorUnits(form.get("amount"));
  if (!minor) redirect(`${back}?error=amount`);
  const amount = (minor / 100).toFixed(2);
  const reserved = await sql.begin(async tx => {
    const [inv] = await tx<{ id: number; balance: string }[]>`
      select i.id, (i.amount - i.discount + i.fine - i.paid)::text as balance from invoices i
      join students s on s.id = i.student_id and s.school_id = i.school_id
      join guardians g on g.id = s.guardian_id and g.school_id = i.school_id
      where i.invoice_no = ${invoice} and i.school_id = ${user.schoolId} and g.user_id = ${user.id}
      and i.status in ${tx(OPEN_INVOICE_STATUSES)} for update of i`;
    if (!inv) return { error: "invoice" } as const;
    const [active] = await tx<{ intent_id: string; created_by: number }[]>`
      select w.intent_id, p.created_by from live_wallet_orders w join payment_intents p on p.id = w.intent_id
      where w.invoice_id = ${inv.id} and w.status in ('pending','review')`;
    if (active) return active.created_by === user.id ? { existing: active.intent_id } : { error: "pending" };
    const balance = toMinorUnits(inv.balance) ?? 0;
    if (minor > balance || minor < Math.min(balance, 50000)) return { error: "amount" };
    const [enabled] = await tx`select 1 from payment_gateways where school_id = ${user.schoolId} and provider = ${provider}
      and enabled and status = 'connected' and mode = ${gateway.sandbox ? "test" : "live"}`;
    if (!enabled) return { error: "gateway" };
    const reference = `SP${randomBytes(9).toString("hex").toUpperCase()}`;
    const intent_id = `pi_${randomBytes(12).toString("hex")}`;
    await tx`insert into payment_intents (id, school_id, invoice_id, amount, gateway, created_by)
      values (${intent_id}, ${user.schoolId}, ${inv.id}, ${amount}, ${provider}, ${user.id})`;
    await tx`insert into live_wallet_orders (intent_id, school_id, invoice_id, reference) values (${intent_id}, ${user.schoolId}, ${inv.id}, ${reference})`;
    return { order: { intent_id, reference, amount, gateway: provider, invoice_id: inv.id } };
  });
  if (reserved.error) redirect(`${back}?error=${reserved.error}`);
  if (reserved.order) await verify(user, reserved.order, { mobile, cnic, email: user.email });
  redirect(`${back}/pending?intent=${reserved.order?.intent_id ?? reserved.existing}`);
}

export async function checkWallet(invoice: string, intent: string) {
  const user = await requireSchoolUser(["parent"]);
  const [order] = await sql<Order[]>`
    update live_wallet_orders w set checked_at = now() from payment_intents p, invoices i, students s, guardians g
    where w.intent_id = ${intent} and w.school_id = ${user.schoolId} and w.intent_id = p.id
    and w.invoice_id = i.id and i.school_id = w.school_id and i.invoice_no = ${invoice}
    and i.student_id = s.id and s.guardian_id = g.id and g.user_id = ${user.id}
    and p.created_by = ${user.id} and w.status = 'pending' and w.checked_at < now() - interval '20 seconds'
    returning w.intent_id, w.reference, p.amount::text, p.gateway, w.invoice_id`;
  if (order) await verify(user, order);
  redirect(`/parent/fees/pay/${encodeURIComponent(invoice)}/pending?intent=${encodeURIComponent(intent)}`);
}
