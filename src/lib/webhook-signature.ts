import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * SchoolPay's signed webhook format: header `x-schoolpay-signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">`.
 * A provider-specific adapter (or a small relay) translates each gateway's callback into this format.
 * Rejects stale timestamps (more than 5 minutes) to stop replays.
 */
export function verifyWebhookSignature(secret: string, header: string | null, body: string, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(",").map((kv) => kv.trim().split("=", 2) as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(nowSec - t) > 300 || !/^[0-9a-f]{64}$/.test(parts.v1 ?? "")) return false;
  const want = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return timingSafeEqual(Buffer.from(want, "hex"), Buffer.from(parts.v1, "hex"));
}

export const signWebhook = (secret: string, body: string, t = Math.floor(Date.now() / 1000)) =>
  `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
