import type { PaymentGateway, ProviderState } from "./types";

/** Stand-in for local development: a page inside this app where you choose what "the provider" says. No money moves. */
export function demoGateway(provider: string): PaymentGateway {
  return {
    provider, mode: "demo", merchant: "demo", methods: [{ code: "", label: provider }], needsMobile: false, refunds: "api",
    createCheckout: async () => ({ kind: "page", path: "provider" }),
    checkStatus: async (order) => ({ state: "pending", code: "", message: "Waiting on the demo provider page.", reference: order.reference }),
    /** The demo page's button press, written as a provider's notification. */
    readNotification: (f) => {
      const outcome = String(f.outcome);
      if (!["paid", "failed", "cancelled"].includes(outcome)) return null;
      return {
        state: outcome as ProviderState, code: "", message: `Demo provider: ${outcome}`, merchant: "demo", currency: "PKR",
        reference: String(f.reference), amountMinor: Number(f.amountMinor), providerRef: `SIM-${String(f.reference).slice(-12)}`,
      };
    },
    acknowledge: () => ({}),
    requestRefund: async () => ({ state: "confirmed", message: "Demo refund" }),
    testConnection: async () => ({ ok: true, message: "The demo gateway is always available." }),
  };
}
