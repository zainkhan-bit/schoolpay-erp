import "server-only";
import { sql } from "./db";
import { demoCheckoutEnabled } from "./fees-core";
import { buildGateway, checkoutEnvironment, REAL_PROVIDERS, type PaymentGateway } from "./gateways";
import { demoGateway } from "./gateways/demo";
import { accountErrors, inCheckoutOrder, type Account } from "./payment-accounts-core";
import { openSecrets } from "./secret-box";

export * from "./payment-accounts-core";

const columns = (q: typeof sql) => q`id, school_id, kind, provider, environment, label, details, merchant_id, secrets, state, check_state, check_message, checked_at::text, callbacks_confirmed_at::text, priority, coalesce(trouble_until > now(), false) as trouble, replaces_id, updated_at::text as version`;
export const schoolAccounts = (schoolId: number) => sql<Account[]>`select ${columns(sql)} from payment_accounts where school_id = ${schoolId} and state <> 'archived' order by (state = 'enabled') desc, priority, id`;
export async function schoolAccount(schoolId: number, id: number) {
  const [a] = await sql<Account[]>`select ${columns(sql)} from payment_accounts where id = ${id} and school_id = ${schoolId}`;
  return a ?? null;
}

/** Credentials are sealed for one school, provider and system, so a row copied elsewhere can't be used. */
export const secretScope = (a: Pick<Account, "school_id" | "provider" | "environment">) => `payment:${a.school_id}:${a.provider}:${a.environment}`;

export type Found = { gateway: PaymentGateway; problem?: undefined } | { gateway: null; problem: string };
/** The provider client for an account. `problem` is safe to show to staff: it never contains a value. */
export function accountGateway(a: Account): Found {
  const no = (problem: string) => ({ gateway: null, problem });
  if (a.kind !== "checkout") return no("Transfers are checked by the accounts office.");
  if (a.environment === "demo") return { gateway: demoGateway(a.provider) };
  if (!REAL_PROVIDERS.some((p) => p === a.provider)) return no(`${a.provider} has no automatic checkout in School Pay.`);
  const missing = Object.values(accountErrors(a));
  if (missing.length) return no(missing.join(" "));
  const secrets = a.secrets ? openSecrets(a.secrets, secretScope(a)) : null;
  if (!secrets) return no("The saved credentials can’t be read on this server. Enter them again, or ask the platform team to check PAYMENT_SECRETS_KEY.");
  return { gateway: buildGateway(a, secrets) };
}

/** Why families don't see an enabled account, or null when they do. */
export function hiddenReason(a: Account): string | null {
  if (a.state !== "enabled") return "Not enabled.";
  if (a.kind !== "checkout") return null;
  if (a.check_state !== "ok") return "The last connection test failed.";
  if (a.environment === "demo") return demoCheckoutEnabled() ? null : "Demo payments are turned off on this site.";
  if (checkoutEnvironment() !== a.environment) return a.environment === "live" ? "Live payments are turned off on this site." : "Sandbox payments are turned off on this site.";
  return accountGateway(a).problem ?? null;
}

/** Accounts a family can use right now: default first, then the backups. Pretend payments never appear next to a real provider. */
export async function usableAccounts(schoolId: number): Promise<Account[]> {
  const usable = (await schoolAccounts(schoolId)).filter((a) => hiddenReason(a) === null);
  const real = usable.some((a) => a.environment === "sandbox" || a.environment === "live");
  return inCheckoutOrder(real ? usable.filter((a) => a.environment !== "demo") : usable);
}

/**
 * The client for the account an attempt started with, even after that account was disabled or replaced. When the school only
 * entered new credentials for the same merchant, the newest ones are used: they are the ones the provider still accepts.
 */
export async function gatewayForAttempt(a: { school_id: number; account_id: number | null; gateway: string; mode: string; merchant_id: string }): Promise<Found & { accountId?: number }> {
  if (a.mode === "manual") return { gateway: null, problem: "Transfers are checked by the accounts office." };
  // Sandbox money must not reach the books of a site that has left the sandbox.
  if (a.mode === "sandbox" && process.env.PAYMENTS_SANDBOX !== "1") return { gateway: null, problem: "This is a sandbox payment, and sandbox payments are turned off on this site." };
  const [account] = await sql<Account[]>`select ${columns(sql)} from payment_accounts where school_id = ${a.school_id} and kind = 'checkout' and state <> 'draft'
    and provider = ${a.gateway} and environment = ${a.mode} and (id = ${a.account_id} or (merchant_id = ${a.merchant_id} and merchant_id <> '')) order by (state = 'archived'), id desc limit 1`;
  return account ? { ...accountGateway(account), accountId: account.id } : { gateway: null, problem: "The merchant account this payment started with is no longer set up." };
}

/** Every account whose provider may still send this school notifications, newest first. */
export async function callbackGateways(schoolId: number, provider: string) {
  const rows = await sql<Account[]>`select ${columns(sql)} from payment_accounts where school_id = ${schoolId} and kind = 'checkout' and provider = ${provider} and environment in ('sandbox','live') and secrets is not null order by (state = 'archived'), id desc limit 20`;
  return rows.filter((a) => a.environment === "live" || process.env.PAYMENTS_SANDBOX === "1").flatMap((a) => { const { gateway } = accountGateway(a); return gateway ? [gateway] : []; });
}

/** What the last call to a provider says about the account: silence moves it behind the backups for a while, refused credentials stop it. */
export async function noteProviderAnswer(accountId: number | null | undefined, answer: "ok" | "unreachable" | "credentials", message = "") {
  if (!accountId) return;
  if (answer === "ok") await sql`update payment_accounts set trouble_until = null where id = ${accountId} and trouble_until is not null`;
  else if (answer === "unreachable") await sql`update payment_accounts set trouble_until = now() + interval '10 minutes' where id = ${accountId} and state = 'enabled'`;
  else await sql`update payment_accounts set check_state = 'error', check_message = ${message}, checked_at = now() where id = ${accountId} and state = 'enabled'`;
}
