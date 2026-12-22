import { randomBytes } from "node:crypto";
import { fromMinorUnits, toMinorUnits } from "./money";
import { GatewayError, postJson, type PaymentGateway, type ProviderReport, type ProviderState } from "./types";

/**
 * Easypaisa mobile account: no hosted page. The family types a mobile number, approves the prompt in the Easypaisa app,
 * and the payment is confirmed only through the authenticated inquiry. Refunds are done in Easypaisa's merchant portal.
 */
export type EasypaisaConfig = { sandbox: boolean; username: string; password: string; store: string; account: string; baseUrl?: string };

const STATES: Record<string, ProviderState> = { PAID: "paid", FAILED: "failed", EXPIRED: "expired", REVERSED: "reversed", BLOCKED: "failed", DROPPED: "cancelled" };

export function readEasypaisa(fields: Record<string, unknown>, config: Pick<EasypaisaConfig, "store" | "account">): ProviderReport {
  const code = String(fields.responseCode ?? ""), status = String(fields.transactionStatus ?? "").toUpperCase();
  const message = String(fields.errorReason ?? fields.responseDesc ?? status).slice(0, 200);
  if (code !== "0000") return { state: "not_found", code, message };
  // Paid through another channel or into another account is not this order's money.
  const ours = String(fields.storeId) === config.store && String(fields.accountNum) === config.account;
  return {
    state: status === "PAID" && fields.paymentMode !== "MA" ? "pending" : STATES[status] ?? "pending", code, message,
    reference: fields.orderId == null ? undefined : String(fields.orderId), merchant: ours ? config.store : `${fields.storeId ?? "?"}/${fields.accountNum ?? "?"}`,
    amountMinor: toMinorUnits(fields.transactionAmount) ?? undefined, currency: "PKR", method: "MA",
    providerRef: fields.transactionId ? String(fields.transactionId).slice(0, 80) : fields.orderId == null ? undefined : String(fields.orderId),
  };
}

export function easypaisa(config: EasypaisaConfig): PaymentGateway {
  const url = config.baseUrl ?? `https://${config.sandbox ? "easypaystg" : "easypay"}.easypaisa.com.pk/easypay-service/rest/v4`;
  const headers = { Credentials: Buffer.from(`${config.username}:${config.password}`).toString("base64") };
  const inquire = async (reference: string) =>
    readEasypaisa(await postJson(`${url}/inquire-transaction`, { orderId: reference, storeId: config.store, accountNum: config.account }, headers), config);
  return {
    provider: "Easypaisa", mode: config.sandbox ? "sandbox" : "live", merchant: config.store, needsMobile: true, refunds: "manual",
    methods: [{ code: "MA", label: "Easypaisa wallet" }],
    async createCheckout(order, customer) {
      if (!customer?.mobile) throw new GatewayError("A mobile number is needed.", "rejected");
      const answer = await postJson(`${url}/initiate-ma-transaction`, {
        orderId: order.reference, storeId: config.store, transactionAmount: fromMinorUnits(order.amountMinor), transactionType: "MA",
        mobileAccountNo: customer.mobile, emailAddress: customer.email,
      }, headers);
      if (answer.responseCode !== undefined && String(answer.responseCode) !== "0000") throw new GatewayError(`Easypaisa did not start the payment: ${String(answer.responseDesc ?? answer.responseCode).slice(0, 120)}`, "rejected");
      return { kind: "prompt" };
    },
    checkStatus: (order) => inquire(order.reference),
    readNotification: () => null,
    acknowledge: () => ({}),
    requestRefund: async () => ({ state: "failed", message: "Refund in the Easypaisa merchant portal, then record the reference here." }),
    async testConnection() {
      try {
        const answer = await inquire(`SPTEST${randomBytes(6).toString("hex").toUpperCase()}`);
        const refused = /credential|auth|merchant|store|account/i.test(answer.message);
        return refused ? { ok: false, message: `Easypaisa refused the account: ${answer.message}` } : { ok: true, message: "Easypaisa answered the status inquiry." };
      } catch (e) {
        return { ok: false, message: e instanceof GatewayError ? e.message : "The connection test failed." };
      }
    },
  };
}
