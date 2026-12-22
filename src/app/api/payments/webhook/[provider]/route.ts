import { callback } from "@/lib/bounded";
import { z } from "zod";
import { asWorker, sql, withSchool } from "@/lib/db";
import { settleIntent, verifyWebhookSignature, WEBHOOK_PROVIDERS } from "@/lib/finance";

export const dynamic = "force-dynamic";

const eventSchema = z.object({
  event_id: z.string().min(4).max(120),
  intent_id: z.string().regex(/^pi_[0-9a-f]{24}$/),
  status: z.enum(["succeeded", "failed"]),
  amount: z.number().positive().max(100_000_000),
  provider_ref: z.string().min(2).max(120),
});

/**
 * Payment gateway callback through SchoolPay's own signed event format. Attempts on a real merchant account are never settled here:
 * they are confirmed by asking the provider (see src/lib/online-payments.ts).
 * Verified (HMAC + timestamp), stored once per provider event id (retries are acknowledged, never re-applied),
 * matched to the checkout intent by id, gateway and exact amount, then settled atomically.
 */
export const POST = callback(async (req: Request, ctx: RouteContext<"/api/payments/webhook/[provider]">) => {
  return asWorker(() => receive(req, ctx));
});

async function receive(req: Request, ctx: RouteContext<"/api/payments/webhook/[provider]">) {
  const { provider } = await ctx.params;
  const cfg = WEBHOOK_PROVIDERS[provider];
  const secret = cfg ? process.env[cfg.secretEnv] : undefined;
  if (!cfg || !secret) return Response.json({ error: "not_configured" }, { status: 404 });
  const body = await req.text();
  if (body.length > 20_000) return Response.json({ error: "too_large" }, { status: 413 });
  if (!verifyWebhookSignature(secret, req.headers.get("x-schoolpay-signature"), body)) {
    await sql`insert into audit_log (school_id, user_id, action, entity, entity_id, details, severity, ip)
      values (null, null, 'payment.webhook_rejected', 'payment_gateway', ${provider}, ${sql.json({ reason: "signature" })}, 'critical', ${(req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim()})`;
    return Response.json({ error: "bad_signature" }, { status: 401 });
  }
  let event: z.infer<typeof eventSchema>;
  try {
    const parsed = eventSchema.safeParse(JSON.parse(body));
    if (!parsed.success) return Response.json({ error: "bad_payload" }, { status: 400 });
    event = parsed.data;
  } catch {
    return Response.json({ error: "bad_payload" }, { status: 400 });
  }
  const [inserted] = await sql<{ id: number }[]>`
    insert into payment_webhook_events (provider, event_id, intent_id, signature_ok, payload)
    values (${provider}, ${event.event_id}, ${event.intent_id}, true, ${sql.json(event)})
    on conflict (provider, event_id) do nothing returning id`;
  // A previous attempt may have committed the event but crashed before processing it.
  // Always use the original persisted payload, including when a provider retries.
  const [stored] = await sql<{ id: number; payload: unknown; processed_at: string | null }[]>`
    select id, payload, processed_at::text from payment_webhook_events
    where provider = ${provider} and event_id = ${event.event_id}`;
  if (!stored) throw new Error("Webhook event could not be loaded");
  if (stored.processed_at) return Response.json({ ok: true, duplicate: true });
  if (!inserted) event = eventSchema.parse(stored.payload);

  const [intent] = await sql<{ gateway: string; school_id: number; verified_by_inquiry: boolean }[]>`
    select p.gateway, p.school_id, p.mode <> 'demo' as verified_by_inquiry
    from payment_intents p where p.id = ${event.intent_id}`;
  let outcome: string;
  if (!intent || intent.gateway !== cfg.gateway) outcome = "unknown_intent";
  else if (intent.verified_by_inquiry) outcome = "provider_inquiry_required";
  else if (event.status === "failed") {
    const r = await withSchool(intent.school_id, () => sql`update payment_intents set status = 'failed', provider_ref = ${event.provider_ref} where id = ${event.intent_id} and status in ('created','processing')`);
    outcome = r.count ? "failed" : "ignored";
  } else {
    const r = await settleIntent(event.intent_id, { providerRef: event.provider_ref, amount: event.amount });
    outcome = r.ok ? (r.replay ? "already_settled" : `settled:${r.receipt}`) : r.reason;
  }
  await sql`update payment_webhook_events set outcome = ${outcome}, processed_at = now() where id = ${stored.id}`;
  if (intent) {
    await sql`insert into audit_log (school_id, user_id, action, entity, entity_id, details, severity, ip)
      values (${intent.school_id}, null, 'payment.webhook', 'payment_intent', ${event.intent_id}, ${sql.json({ provider, outcome, ref: event.provider_ref })}, ${outcome.startsWith("settled") || outcome === "already_settled" ? "info" : "warning"}, '')`;
  }
  // 200 for anything we have recorded, so the gateway stops retrying; mismatches are left for reconciliation.
  return Response.json({ ok: true, outcome });
}
