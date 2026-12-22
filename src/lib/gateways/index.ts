import "server-only";
import { easypaisa, type EasypaisaConfig } from "./easypaisa";
import { jazzcash, JAZZCASH_METHODS, type JazzCashConfig } from "./jazzcash";
import type { PaymentGateway } from "./types";

/** Providers with a real integration. The others in payment_gateways only work with the demo page. */
export const REAL_PROVIDERS = ["JazzCash", "Easypaisa"] as const;

const REQUIRED: Record<string, string[]> = { JazzCash: ["merchant", "password", "salt"], Easypaisa: ["username", "password", "store", "account"] };
const isLocal = (url: string) => /^http:\/\/(localhost|127\.0\.0\.1):\d+(\/|$)/.test(url);

/**
 * The merchant account one school uses with one provider. Credentials live only in the server's PAYMENT_WALLET_MERCHANTS
 * secret, keyed by school ID, so a school can never be paid into another school's account. `problem` is safe to show to staff:
 * it names what is missing and never a value.
 */
export function gatewayFor(schoolId: number, provider: string): { gateway: PaymentGateway; problem?: undefined } | { gateway: null; problem: string } {
  const no = (problem: string) => ({ gateway: null, problem });
  if (!REQUIRED[provider]) return no(`${provider} has no live integration yet.`);
  let all: Record<string, Record<string, Record<string, unknown>>>;
  try {
    all = JSON.parse(process.env.PAYMENT_WALLET_MERCHANTS || "{}");
  } catch {
    return no("PAYMENT_WALLET_MERCHANTS on the server is not valid JSON.");
  }
  const c = all?.[schoolId]?.[provider];
  if (!c || typeof c !== "object") return no(`No ${provider} credentials are stored on the server for this school (ID ${schoolId}).`);
  const missing = REQUIRED[provider].filter((key) => typeof c[key] !== "string" || !c[key]);
  if (missing.length) return no(`The server’s ${provider} credentials are missing: ${missing.join(", ")}.`);
  if (typeof c.sandbox !== "boolean") return no("The server’s credentials must say whether they are sandbox (true) or live (false).");
  if (c.sandbox && process.env.PAYMENTS_SANDBOX !== "1") return no("These are sandbox credentials, and sandbox payments are turned off on this server (PAYMENTS_SANDBOX).");
  if (!c.sandbox && process.env.PAYMENTS_LIVE !== "1") return no("These are live credentials, and live payments are turned off on this server (PAYMENTS_LIVE).");
  // An alternative address is only for the simulator on the same machine; real credentials always go to the provider's own host.
  if (c.baseUrl !== undefined && !(c.sandbox && typeof c.baseUrl === "string" && isLocal(c.baseUrl))) return no("baseUrl is only allowed for a sandbox simulator on this machine.");
  if (provider === "Easypaisa") return { gateway: easypaisa(c as unknown as EasypaisaConfig) };
  if (c.platform !== undefined && c.platform !== "current" && c.platform !== "classic") return no("platform must be current or classic.");
  if (!Array.isArray(c.methods) || !c.methods.some((m) => String(m) in JAZZCASH_METHODS)) {
    return no(`List the channels in the merchant agreement as methods: ${Object.keys(JAZZCASH_METHODS).join(", ")}.`);
  }
  return { gateway: jazzcash(c as unknown as JazzCashConfig) };
}

/** Same account the attempt was started with. After a merchant or mode change, old attempts must not be asked about in the new account. */
export function gatewayForAttempt(a: { school_id: number; gateway: string; mode: string; merchant_id: string }) {
  const found = gatewayFor(a.school_id, a.gateway);
  if (!found.gateway) return found;
  if (found.gateway.mode !== a.mode || (a.merchant_id && found.gateway.merchant !== a.merchant_id)) {
    return { gateway: null, problem: "This payment was started with a merchant account that is no longer configured." };
  }
  return found;
}

export { fromMinorUnits, toMinorUnits } from "./money";
export * from "./types";
