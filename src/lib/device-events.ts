import { createHmac, timingSafeEqual } from "node:crypto";

export function validDeviceSignature(body: string, timestamp: string, signature: string, secret: string, now = Date.now()) {
  if (!/^\d{13}$/.test(timestamp) || Math.abs(now - Number(timestamp)) > 300_000 || !/^[a-f0-9]{64}$/.test(signature) || secret.length < 32) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest();
  return timingSafeEqual(Buffer.from(signature, "hex"), expected);
}

export function validDeviceTime(at: Date, now = Date.now()) {
  const elapsed = now - at.getTime();
  return Number.isFinite(elapsed) && elapsed >= -120_000 && elapsed <= 30 * 86400_000;
}
