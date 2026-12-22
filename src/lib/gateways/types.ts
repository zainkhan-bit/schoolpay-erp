/**
 * The small contract every payment provider implements, including the demo gateway. The rest of the app only speaks
 * this language: it never reads a provider's own field names. Amounts are integers in paisa.
 */

export type GatewayMode = "demo" | "sandbox" | "live";

/** What the provider says about one order. Only `paid` may lead to a posted payment, and only after it is matched to the attempt. */
export type ProviderState = "paid" | "pending" | "failed" | "cancelled" | "expired" | "not_found" | "refunded" | "reversed" | "disputed";

/** A provider's answer that has passed its signature check. Fields the provider left out are undefined, never guessed. */
export type ProviderReport = {
  state: ProviderState;
  code: string;
  message: string;
  reference?: string;
  merchant?: string;
  amountMinor?: number;
  currency?: string;
  providerRef?: string;
  method?: string;
  feeMinor?: number;
  netMinor?: number;
  settledOn?: string;
};

export type Order = { reference: string; amountMinor: number; invoiceNo: string; expiresAt: Date; method: string; returnUrl: string };
export type Customer = { mobile: string; email: string };

export type Checkout =
  /** Hosted page opened by posting a signed form from the family's browser. */
  | { kind: "form"; action: string; fields: Record<string, string> }
  /** Page inside this app (the demo provider). */
  | { kind: "page"; path: string }
  /** The provider sent an approval prompt to the customer's phone; there is no page to open. */
  | { kind: "prompt" };

export type RefundResult = { state: "confirmed" | "failed" | "unknown"; providerRef?: string; message: string };

export type PaymentMethod = { code: string; label: string };

export interface PaymentGateway {
  provider: string;
  mode: GatewayMode;
  merchant: string;
  /** Channels enabled on this school's merchant account. Nothing else is offered to families. */
  methods: PaymentMethod[];
  /** True when the customer types a mobile number here because the provider has no hosted page. */
  needsMobile: boolean;
  /** "manual": staff refund in the provider's portal and record the proof here. */
  refunds: "api" | "manual";
  createCheckout(order: Order, customer?: Customer): Promise<Checkout>;
  /** Asks the provider for the current state. Throws GatewayError when there is no trustworthy answer. */
  checkStatus(order: Pick<Order, "reference" | "amountMinor">): Promise<ProviderReport>;
  /** Verifies a callback. Null means it was not signed by this merchant's provider account. */
  readNotification(fields: Record<string, unknown>): ProviderReport | null;
  /** The answer the provider expects after a notification has been stored. */
  acknowledge(): Record<string, string>;
  requestRefund(order: { reference: string; amountMinor: number; method: string }): Promise<RefundResult>;
  /** Checks the credentials without moving money. */
  testConnection(): Promise<{ ok: boolean; message: string }>;
}

/** The provider could not be reached or its answer could not be trusted. The attempt stays as it was. */
export class GatewayError extends Error {
  constructor(message: string, readonly code: "unreachable" | "credentials" | "signature" | "rejected" = "unreachable") {
    super(message);
    this.name = "GatewayError";
  }
}

const SECRET = /password|securehash|salt|mpin|credential|cvv/i;
const PERSONAL = /mobile|msisdn|cnic|email|card|customer/i;
/** Copy of a provider payload that is safe to store: secrets are dropped, phone, CNIC and card numbers keep two digits. */
export function maskPayload(fields: Record<string, unknown>) {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields).slice(0, 60)) {
    if (SECRET.test(key) || value == null || typeof value === "object") continue;
    const text = String(value).slice(0, 200);
    if (!text) continue;
    out[key.slice(0, 60)] = PERSONAL.test(key) ? `••••${text.slice(-2)}` : text;
  }
  return out;
}
/** Merchant references are shown to staff with the middle hidden. */
export const maskId = (id: string) => (id.length <= 4 ? "••••" : `${id.slice(0, 2)}••••${id.slice(-2)}`);

export async function postJson(url: string, body: Record<string, string>, headers: Record<string, string> = {}) {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(12_000),
      headers: { "Content-Type": "application/json", Accept: "application/json", ...headers }, body: JSON.stringify(body),
    });
  } catch {
    throw new GatewayError("The payment provider could not be reached.");
  }
  if (!response.ok) throw new GatewayError(`The payment provider answered with an error (HTTP ${response.status}).`);
  const data: unknown = await response.json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new GatewayError("The payment provider sent an answer that could not be read.");
  return data as Record<string, unknown>;
}
