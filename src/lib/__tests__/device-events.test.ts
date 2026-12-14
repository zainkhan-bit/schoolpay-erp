import { createHmac } from "node:crypto";
import { expect, it } from "vitest";
import { validDeviceSignature, validDeviceTime } from "../device-events";

it("accepts a fresh signed bridge message and rejects modified or replayed timestamps", () => {
  const now = 1_800_000_000_000;
  const timestamp = String(now);
  const body = '{"kind":"gps"}';
  const secret = "test-only-connector-signing-secret";
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  expect(validDeviceSignature(body, timestamp, signature, secret, now)).toBe(true);
  expect(validDeviceSignature(body + " ", timestamp, signature, secret, now)).toBe(false);
  expect(validDeviceSignature(body, timestamp, signature, secret, now + 360_000)).toBe(false);
  expect(validDeviceTime(new Date(now + 121_000), now)).toBe(false);
});
