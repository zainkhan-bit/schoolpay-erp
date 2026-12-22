import "server-only";
import { easypaisa } from "./easypaisa";
import { jazzcash, JAZZCASH_METHODS } from "./jazzcash";
import type { PaymentGateway } from "./types";

/** Providers with a real integration. */
export const REAL_PROVIDERS = ["JazzCash", "Easypaisa"] as const;

/** The one system real checkouts use on this server. Sandbox accounts are never shown to families of a live site. */
export const checkoutEnvironment = () => (process.env.PAYMENTS_LIVE === "1" ? "live" : process.env.PAYMENTS_SANDBOX === "1" ? "sandbox" : null);

/** The simulator is only reached by sandbox accounts it made up itself, and only on this machine. */
function simulator(environment: string, merchant: string) {
  const origin = process.env.PAYMENTS_SIMULATOR_ORIGIN ?? "";
  return environment === "sandbox" && process.env.PAYMENTS_SANDBOX === "1" && /^SIM\d+$/.test(merchant) && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin) ? { baseUrl: origin } : {};
}

type Config = { provider: string; environment: string; merchant_id: string; details: { channels?: string[]; platform?: string; account?: string } };
/** Builds the provider's client from one account. `secrets` are the decrypted credentials and never leave the server. */
export function buildGateway(a: Config, secrets: Record<string, string>): PaymentGateway {
  const sandbox = a.environment === "sandbox", local = simulator(a.environment, a.merchant_id);
  if (a.provider === "Easypaisa") return easypaisa({ sandbox, username: secrets.username, password: secrets.password, store: a.merchant_id, account: a.details.account ?? "", ...(local.baseUrl ? { baseUrl: `${local.baseUrl}/easypaisa` } : {}) });
  return jazzcash({
    sandbox, merchant: a.merchant_id, password: secrets.password, salt: secrets.salt, mpin: secrets.mpin || undefined,
    methods: (a.details.channels ?? []).filter((m) => m in JAZZCASH_METHODS), platform: a.details.platform === "classic" ? "classic" : "current", ...local,
  });
}

export { fromMinorUnits, toMinorUnits } from "./money";
export * from "./types";
