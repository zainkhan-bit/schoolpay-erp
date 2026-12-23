import { callback } from "@/lib/bounded";
import { sql, withSchool } from "@/lib/db";
import { finishNotification, recheckAttempt, recordNotification } from "@/lib/online-payments";
import { readCallback } from "@/lib/payment-callbacks";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Server-to-server payment notification (JazzCash "IPN"). The signature says who sent it; the status inquiry made here says what
 * happened. Only the inquiry can post a payment, so a replayed or out-of-date notification is harmless.
 */
export const POST = callback(async (req: Request, ctx: RouteContext<"/api/payments/ipn/[provider]/[school]">) => {
  const call = await readCallback(req, await ctx.params, "ipn");
  if (!call.ok) return Response.json({ error: "rejected" }, { status: call.status });
  return withSchool(call.schoolId, () => handle(call));
});

async function handle({ schoolId, gateway, report, fields }: Extract<Awaited<ReturnType<typeof readCallback>>, { ok: true }>) {
  const event = await recordNotification(schoolId, gateway.provider, "ipn", fields, report);
  let outcome = "unknown_reference";
  if (event.attemptId) {
    const r = await recheckAttempt(event.attemptId, { schoolId, force: true });
    outcome = r.checked ? (r.reason ?? r.status) : "check_later";
    // The provider's inquiry can lag behind its notification: look again soon instead of waiting for the usual schedule.
    if (r.status === "processing" || r.status === "created") {
      await sql`update payment_intents set next_check_at = least(coalesce(next_check_at, now() + interval '1 minute'), now() + interval '1 minute') where id = ${event.attemptId} and status in ('created','processing')`;
    }
    if (event.fresh) await sql`insert into audit_log (school_id, user_id, action, entity, entity_id, details, severity, ip)
      values (${schoolId}, null, 'payment.notification', 'payment_intent', ${event.attemptId}, ${sql.json({ provider: gateway.provider, code: report.code, outcome })}, ${outcome === "succeeded" ? "info" : "warning"}, '')`;
  }
  await finishNotification(event.eventId, outcome);
  return Response.json(gateway.acknowledge());
}
