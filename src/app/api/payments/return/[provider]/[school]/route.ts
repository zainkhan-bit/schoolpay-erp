import { callback } from "@/lib/bounded";
import { sql, withSchool } from "@/lib/db";
import { appUrl } from "@/lib/mailer";
import { applyReport, finishNotification, recheckAttempt, recordNotification } from "@/lib/online-payments";
import { readCallback } from "@/lib/payment-callbacks";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Where the provider's page sends the family's browser afterwards. It never posts a payment on the browser's word: it asks the
 * provider, then shows the status page. A signed "failed" or "cancelled" may close the attempt, because that moves no money
 * and a later confirmation is still accepted.
 */
export const POST = callback(async (req: Request, ctx: RouteContext<"/api/payments/return/[provider]/[school]">) => {
  const params = await ctx.params;
  const call = await readCallback(req, params, "return");
  const go = async (path: string) => Response.redirect(`${await appUrl()}${path}`, 303);
  if (!call.schoolId) return new Response("Not found", { status: call.ok ? 404 : call.status });
  return go(await withSchool(call.schoolId, () => statusPath(call)));
}, true);

async function statusPath(call: Awaited<ReturnType<typeof readCallback>>) {
  let reference = call.ok ? undefined : call.reference;
  if (call.ok) {
    reference = call.report.reference;
    const event = await recordNotification(call.schoolId, call.gateway.provider, "return", call.fields, call.report);
    if (event.attemptId) {
      let r = await recheckAttempt(event.attemptId, { schoolId: call.schoolId, force: true });
      if (r.checked && (r.status === "processing" || r.status === "expired") && (call.report.state === "failed" || call.report.state === "cancelled")) {
        r = { ...(await applyReport(event.attemptId, { state: call.report.state, code: call.report.code, message: call.report.message }, "notification")), checked: true };
      }
      await finishNotification(event.eventId, r.checked ? (r.reason ?? r.status) : "check_later");
    }
  }
  const [a] = reference ? await sql<{ id: string; invoice_no: string; student: boolean }[]>`
    select p.id, i.invoice_no, coalesce(u.role = 'student', false) as student from payment_intents p join invoices i on i.id = p.invoice_id left join users u on u.id = p.created_by
    where p.reference = ${reference} and p.school_id = ${call.schoolId!}` : [];
  // The status page checks who is signed in, so this address reveals nothing to anyone else.
  return a ? `/${a.student ? "student" : "parent"}/fees/pay/${encodeURIComponent(a.invoice_no)}/pending?intent=${a.id}` : "/login";
}

export const GET = async () => Response.redirect(`${await appUrl()}/login`, 303);
