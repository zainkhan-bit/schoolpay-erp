import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ row: null as null | { id: number; payload: unknown; processed_at: string | null }, settle: vi.fn(), byInquiry: false }));
vi.mock("@/lib/db", () => {
  const sql = Object.assign(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    if (query.includes("insert into payment_webhook_events")) {
      if (state.row) return [];
      state.row = { id: 1, payload: values[3], processed_at: null };
      return [{ id: 1 }];
    }
    if (query.includes("select id, payload, processed_at")) return state.row ? [state.row] : [];
    if (query.includes("select p.gateway, p.school_id")) return [{ gateway: "Stripe", school_id: 1, verified_by_inquiry: state.byInquiry }];
    if (query.includes("update payment_webhook_events")) { state.row!.processed_at = "2026-01-01"; return []; }
    if (query.includes("insert into audit_log")) return [];
    throw new Error(`Unexpected SQL: ${query}`);
  }, { json: (value: unknown) => value });
  // The database decides what each scope may touch; here only the settlement logic is under test.
  return { sql, asWorker: (fn: () => unknown) => fn(), withSchool: (_school: number, fn: () => unknown) => fn() };
});
vi.mock("@/lib/finance", () => ({
  settleIntent: state.settle,
  verifyWebhookSignature: () => true,
  WEBHOOK_PROVIDERS: { stripe: { gateway: "Stripe", secretEnv: "PAYMENT_WEBHOOK_SECRET_STRIPE" } },
}));
import { POST } from "./route";

const event = { event_id: "evt_1234", intent_id: `pi_${"a".repeat(24)}`, status: "succeeded", amount: 500, provider_ref: "ref_1" };
const request = (body = event) => new Request("http://localhost/api/payments/webhook/stripe", { method: "POST", body: JSON.stringify(body) });
const context = { params: Promise.resolve({ provider: "stripe" }) };

describe("payment webhook recovery", () => {
  beforeEach(() => {
    state.row = null;
    state.byInquiry = false;
    state.settle.mockReset();
    process.env.PAYMENT_WEBHOOK_SECRET_STRIPE = "test";
  });
  it("never settles an attempt on a real merchant account", async () => {
    state.byInquiry = true;
    expect(await (await POST(request(), context)).json()).toEqual({ ok: true, outcome: "provider_inquiry_required" });
    expect(state.settle).not.toHaveBeenCalled();
  });
  it("retries an event recorded before settlement crashed, using the original payload", async () => {
    state.settle.mockRejectedValueOnce(new Error("interrupted")).mockResolvedValueOnce({ ok: true, receipt: "RCPT-1", replay: false });
    await expect(POST(request(), context)).rejects.toThrow("interrupted");
    const retry = await POST(request({ ...event, amount: 999 }), context);
    expect(await retry.json()).toEqual({ ok: true, outcome: "settled:RCPT-1" });
    expect(state.settle).toHaveBeenLastCalledWith(event.intent_id, { providerRef: "ref_1", amount: 500 });
    const duplicate = await POST(request(), context);
    expect(await duplicate.json()).toEqual({ ok: true, duplicate: true });
    expect(state.settle).toHaveBeenCalledTimes(2);
  });
});
