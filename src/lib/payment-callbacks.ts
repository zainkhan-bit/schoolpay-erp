import "server-only";
import { sql, withSchool } from "./db";
import { callbackGateways } from "./payment-accounts";
import { REAL_PROVIDERS, type PaymentGateway, type ProviderReport } from "./gateways";

/**
 * Reads a provider callback for one school. The address names the school, and the message must be signed with that school's
 * own merchant secret, so a callback for one school can't touch another.
 */
export async function readCallback(req: Request, params: { provider: string; school: string }, source: "ipn" | "return"): Promise<
  { ok: true; schoolId: number; gateway: PaymentGateway; fields: Record<string, unknown>; report: ProviderReport } | { ok: false; status: number; schoolId?: number; reference?: string }
> {
  const provider = REAL_PROVIDERS.find((p) => p.toLowerCase() === params.provider);
  const schoolId = /^\d{1,9}$/.test(params.school) ? Number(params.school) : 0;
  if (!provider || !schoolId) return { ok: false, status: 404 };
  // The address only says which school's keys to try. Nothing is trusted until one of them has verified the signature.
  return withSchool(schoolId, () => verifyFor(schoolId, provider, req, source));
}

async function verifyFor(schoolId: number, provider: (typeof REAL_PROVIDERS)[number], req: Request, source: "ipn" | "return"): ReturnType<typeof readCallback> {
  const gateways = await callbackGateways(schoolId, provider);
  if (!gateways.length) return { ok: false, status: 404 };
  const body = await req.text();
  if (body.length > 20_000) return { ok: false, status: 413 };
  let fields: Record<string, unknown>;
  try {
    fields = (req.headers.get("content-type") ?? "").includes("json") ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body));
    if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new Error("shape");
  } catch {
    return { ok: false, status: 400, schoolId };
  }
  // A school can have replaced its account while payments were open, so the signature decides which of its accounts this is about.
  for (const gateway of gateways) {
    const report = gateway.readNotification(fields);
    if (report) return { ok: true, schoolId, gateway, fields, report };
  }
  const reference = /^[A-Za-z0-9]{4,40}$/.test(String(fields.pp_TxnRefNo)) ? String(fields.pp_TxnRefNo) : undefined;
  // One line per reference and hour, so a flood of forged calls can't fill the audit log.
  await sql`insert into audit_log (school_id, user_id, action, entity, entity_id, details, severity, ip)
    select ${schoolId}, null, 'payment.callback_rejected', 'payment_gateway', ${provider}, ${sql.json({ source, reason: "signature", reference: reference ?? null })}, 'critical', ${(req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim()}
    where (select count(*) from audit_log where school_id = ${schoolId} and action = 'payment.callback_rejected' and created_at > now() - interval '1 hour') < 50`;
  return { ok: false, status: 401, schoolId, reference };
}
