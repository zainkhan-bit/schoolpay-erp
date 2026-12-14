import { describe, expect, it } from "vitest";
import { signWebhook, verifyWebhookSignature } from "./webhook-signature";

const secret = "whsec_test_123";
const body = JSON.stringify({ event_id: "evt_1", intent_id: "pi_" + "a".repeat(24), status: "succeeded", amount: 5000, provider_ref: "T1" });

describe("payment webhook signatures", () => {
  it("accepts a correctly signed, fresh body", () => {
    expect(verifyWebhookSignature(secret, signWebhook(secret, body), body)).toBe(true);
  });
  it("rejects tampering, wrong secrets, stale timestamps and junk", () => {
    expect(verifyWebhookSignature(secret, signWebhook(secret, body), body.replace("5000", "50"))).toBe(false);
    expect(verifyWebhookSignature(secret, signWebhook("other", body), body)).toBe(false);
    const old = Math.floor(Date.now() / 1000) - 600;
    expect(verifyWebhookSignature(secret, signWebhook(secret, body, old), body)).toBe(false);
    expect(verifyWebhookSignature(secret, null, body)).toBe(false);
    expect(verifyWebhookSignature(secret, "t=abc,v1=zz", body)).toBe(false);
    expect(verifyWebhookSignature("", signWebhook("", body), body)).toBe(false);
  });
});
