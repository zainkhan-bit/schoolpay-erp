"use server";

import { redirect } from "next/navigation";
import type { TransactionSql } from "postgres";
import { audit, requireSchoolUser } from "../auth";
import { sql } from "../db";
import { demoCheckoutEnabled } from "../fees-core";
import { checkoutEnvironment } from "../gateways";
import { JAZZCASH_METHODS } from "../gateways/jazzcash";
import { appUrl } from "../mailer";
import { accountErrors, accountGateway, accountLabel, CATALOGUE, cleanNumber, methodName, schoolAccount, secretScope, SECRET_FIELDS, type Account, type AccountDetails, type Environment } from "../payment-accounts";
import { requirePermission } from "../permissions";
import { rateLimit } from "../rate-limit";
import { openSecrets, sealSecrets, secretsReady } from "../secret-box";

const HOME = "/accountant/gateways";
const step = (id: number, name: string, query = "") => `${HOME}/${id}?step=${name}${query && `&${query}`}`;

/** These settings decide where families' money goes, so only people who manage the school's settings change them. */
async function settings() {
  const user = await requireSchoolUser(["school_admin", "accountant"]);
  await requirePermission(user, "settings.manage");
  return user;
}
type User = Awaited<ReturnType<typeof settings>>;
async function own(user: User, id: number) {
  const a = Number.isInteger(id) ? await schoolAccount(user.schoolId, id) : null;
  if (!a) redirect(`${HOME}?error=missing`);
  return a;
}
/** Settings that are being used are never edited in place: payments under way keep the account they started with. */
async function draft(user: User, id: number) {
  const a = await own(user, id);
  if (a.state !== "draft") redirect(`${HOME}/${id}?error=locked`);
  return a;
}
const record = (user: User, action: string, a: Pick<Account, "id" | "kind" | "provider" | "label" | "details" | "merchant_id" | "environment">, details: object = {}, severity: "info" | "warning" = "warning") =>
  audit(user, `payment_method.${action}`, "payment_account", a.id, { method: methodName(a), account: accountLabel(a), environment: a.environment, ...details }, severity);

export async function createAccount(form: FormData) {
  const user = await settings();
  const chosen = CATALOGUE.find((c) => c.key === form.get("method"));
  if (!chosen) redirect(`${HOME}/new?error=method`);
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from payment_accounts where school_id = ${user.schoolId} and state <> 'archived'`;
  if (n >= 20) redirect(`${HOME}/new?error=many`);
  const environment: Environment = chosen.kind !== "checkout" ? "manual" : checkoutEnvironment() ?? (demoCheckoutEnabled() ? "demo" : "sandbox");
  const [a] = await sql<{ id: number }[]>`insert into payment_accounts (school_id, kind, provider, environment, created_by) values (${user.schoolId}, ${chosen.kind}, ${chosen.provider}, ${environment}, ${user.id}) returning id`;
  await audit(user, "payment_method.draft_created", "payment_account", a.id, { method: chosen.name });
  redirect(step(a.id, "details"));
}

/** Saves whatever has been entered, complete or not. "Continue" then goes on only when nothing is missing. */
export async function saveAccountDetails(id: number, form: FormData) {
  const user = await settings();
  const a = await draft(user, id);
  const text = (key: string, max: number) => String(form.get(key) ?? "").trim().slice(0, max);
  const next: Pick<Account, "kind" | "provider" | "environment" | "label" | "details" | "merchant_id"> = { ...a, label: text("label", 60), details: {} };
  let sealed = a.secrets;
  const secretsChanged: string[] = [];
  if (a.kind === "checkout") {
    const wanted = text("environment", 10);
    next.environment = wanted === "live" || wanted === "sandbox" || (wanted === "demo" && demoCheckoutEnabled()) ? wanted : a.environment;
    next.merchant_id = text("merchant_id", 40);
    const details: AccountDetails = {};
    if (a.provider === "JazzCash" && next.environment !== "demo") {
      details.channels = form.getAll("channels").map(String).filter((c) => c in JAZZCASH_METHODS);
      details.platform = form.get("platform") === "classic" ? "classic" : "current";
    }
    if (a.provider === "Easypaisa" && next.environment !== "demo") details.account = text("account", 20);
    // Sandbox and live credentials never mix: changing the system starts with an empty set.
    const kept = a.secrets && next.environment === a.environment ? openSecrets(a.secrets, secretScope(a)) ?? {} : {};
    const values: Record<string, string> = { ...kept };
    for (const f of SECRET_FIELDS[a.provider] ?? []) {
      const given = next.environment === "demo" ? "" : text(f.key, 200);
      if (given) { values[f.key] = given; secretsChanged.push(f.key); }
      else if (f.optional && form.get(`remove_${f.key}`) === "on" && values[f.key]) { delete values[f.key]; secretsChanged.push(f.key); }
    }
    if (secretsChanged.length && !secretsReady()) redirect(step(id, "details", "error=key"));
    details.saved = Object.keys(values);
    sealed = !details.saved.length ? null : secretsChanged.length || next.environment !== a.environment ? sealSecrets(values, secretScope({ ...a, environment: next.environment })) : a.secrets;
    next.details = details;
  } else {
    next.details = { title: text("title", 80), number: cleanNumber(text("number", 40)), instructions: text("instructions", 500), ...(a.kind === "bank" ? { bank: text("bank", 60) } : {}) };
    if (a.kind === "wallet") next.details.number = next.details.number!.replace(/\D/g, "").replace(/^92(?=3\d{9}$)/, "0");
  }
  const changed = [...(next.label !== a.label ? ["label"] : []), ...(next.environment !== a.environment ? ["environment"] : []), ...(next.merchant_id !== a.merchant_id ? ["merchant_id"] : []),
    ...["bank", "title", "number", "instructions", "channels", "platform", "account"].filter((k) => JSON.stringify(next.details[k as keyof AccountDetails] ?? "") !== JSON.stringify(a.details[k as keyof AccountDetails] ?? "")), ...secretsChanged];
  if (changed.length) {
    // A check says something only about the exact details it was made with.
    const recheck = changed.some((c) => c !== "label");
    const done = await sql`update payment_accounts set label = ${next.label}, environment = ${next.environment}, merchant_id = ${next.merchant_id}, details = ${sql.json(next.details as never)}, secrets = ${sealed}, updated_at = now(),
      check_state = case when ${recheck} then 'none' else check_state end, check_message = case when ${recheck} then '' else check_message end, checked_at = case when ${recheck} then null else checked_at end,
      callbacks_confirmed_at = case when ${recheck} then null else callbacks_confirmed_at end where id = ${id} and state = 'draft'`;
    if (!done.count) redirect(`${HOME}/${id}?error=locked`);
    await record(user, "draft_saved", { ...a, ...next }, { changed }, "info");
  }
  if (form.get("then") !== "continue") redirect(`${HOME}?saved=draft`);
  redirect(Object.keys(accountErrors(next)).length ? step(id, "details", "check=1") : step(id, "verify"));
}

/** Transfers: a person confirms the receiving details. Automatic checkout: the provider is asked whether it accepts the account. */
export async function checkAccount(id: number, form: FormData) {
  const user = await settings();
  const a = await own(user, id);
  if (a.state === "archived") redirect(`${HOME}/${id}?error=locked`);
  const at = (query: string) => (a.state === "draft" ? step(id, "verify", query) : `${HOME}/${id}?${query}`);
  if (Object.keys(accountErrors(a)).length) redirect(a.state === "draft" ? step(id, "details", "check=1") : at("error=incomplete"));
  if (a.kind !== "checkout") {
    if (a.state !== "draft") redirect(`${HOME}/${id}`);
    if (form.get("reviewed") !== "on") redirect(at("error=review"));
    // The reviewer approves the version on the screen, not one someone else saved in the meantime.
    const done = await sql`update payment_accounts set check_state = 'ok', check_message = '', checked_at = now(), checked_by = ${user.id} where id = ${id} and state = 'draft' and updated_at::text = ${String(form.get("version") ?? "")}`;
    if (!done.count) redirect(at("error=changed"));
    await record(user, "details_reviewed", a, {}, "info");
    redirect(step(id, "preview"));
  }
  if (!(await rateLimit(`gateway-test:${user.schoolId}`, 10, 600))) redirect(at("error=busy"));
  const { gateway, problem } = accountGateway(a);
  const { ok, message } = !gateway ? { ok: false, message: problem } : a.environment === "demo" && /^fail/i.test(a.merchant_id) ? { ok: false, message: "The demo provider refused this merchant reference." } : await gateway.testConnection();
  await sql`update payment_accounts set check_state = ${ok ? "ok" : "error"}, check_message = ${message}, checked_at = now(), checked_by = ${user.id}, trouble_until = null where id = ${id}`;
  await record(user, ok ? "test_passed" : "test_failed", a, { message }, ok ? "info" : "warning");
  redirect(at(ok ? "tested=1" : "error=test"));
}

/** Enables a finished draft or a disabled account, and archives the one it replaces. New checkouts use it from this moment. */
export async function enableAccount(id: number, form: FormData) {
  const user = await settings();
  const a = await own(user, id);
  const at: (error: string) => never = (error) => redirect(a.state === "draft" ? step(id, "enable", `error=${error}`) : `${HOME}/${id}?error=${error}`);
  if (a.state !== "draft" && a.state !== "disabled") redirect(`${HOME}/${id}`);
  if (Object.keys(accountErrors(a)).length) at("incomplete");
  if (a.check_state !== "ok") at("unchecked");
  if (a.environment === "live") {
    // Live money needs the administrator in person, whatever other permissions the school has given out.
    if (user.role !== "school_admin") at("admin_only");
    if (checkoutEnvironment() !== "live") at("live_off");
    if (!(await appUrl()).startsWith("https://")) at("https");
    if (form.get("activate") !== "on") at("activate");
    if (a.provider === "JazzCash" && form.get("callbacks") !== "on" && !a.callbacks_confirmed_at) at("callbacks");
  }
  if (a.environment === "sandbox" && checkoutEnvironment() !== "sandbox") at("sandbox_off");
  if (a.environment === "demo" && !demoCheckoutEnabled()) at("demo_off");
  const place = form.get("place") === "default" ? "default" : "backup";
  const done = await sql.begin(async (tx) => {
    const list = await ordered(tx, user.schoolId);
    const made = await tx`update payment_accounts set state = 'enabled', updated_at = now(), callbacks_confirmed_at = case when ${form.get("callbacks") === "on"} then now() else callbacks_confirmed_at end
      where id = ${id} and state in ('draft','disabled') and check_state = 'ok' and updated_at::text = ${String(form.get("version") ?? "")}`;
    if (!made.count) return null;
    const replaced = a.state === "draft" && a.replaces_id ? await tx<{ id: number }[]>`update payment_accounts set state = 'archived', updated_at = now() where id = ${a.replaces_id} and school_id = ${user.schoolId} and state <> 'archived' returning id` : [];
    const spot = replaced.length ? list.indexOf(replaced[0].id) : -1;
    const rest = list.filter((x) => x !== id && x !== replaced[0]?.id);
    // A replacement keeps the place of the account it replaces.
    rest.splice(place === "default" ? 0 : spot >= 0 ? spot : rest.length, 0, id);
    await reorder(tx, rest);
    return { replaced: replaced[0]?.id, position: rest.indexOf(id) + 1 };
  });
  if (!done) at("changed");
  await record(user, "enabled", a, { ...done });
  redirect(`${HOME}?enabled=${id}`);
}

/** Ids of the enabled accounts in checkout order, with the school's list locked so two people can't reorder it at once. */
async function ordered(tx: TransactionSql, schoolId: number) {
  await tx`select pg_advisory_xact_lock(3838, ${schoolId})`;
  return (await tx<{ id: number }[]>`select id from payment_accounts where school_id = ${schoolId} and state = 'enabled' order by priority, id for update`).map((r) => r.id);
}
async function reorder(tx: TransactionSql, ids: number[]) {
  for (const [i, id] of ids.entries()) await tx`update payment_accounts set priority = ${i + 1} where id = ${id} and priority <> ${i + 1}`;
}

export async function moveAccount(id: number, to: "default" | "up" | "down") {
  const user = await settings();
  const a = await own(user, id);
  const moved = await sql.begin(async (tx) => {
    const list = await ordered(tx, user.schoolId), from = list.indexOf(id);
    const target = to === "default" ? 0 : to === "up" ? from - 1 : from + 1;
    if (from < 0 || target < 0 || target >= list.length || target === from) return null;
    list.splice(target, 0, ...list.splice(from, 1));
    await reorder(tx, list);
    return { from: from + 1, to: target + 1 };
  });
  if (moved) await record(user, "reordered", a, moved);
  redirect(`${HOME}?ordered=1`);
}

/** New checkouts stop using it at once. Payments already started keep it, so late confirmations still arrive. */
export async function disableAccount(id: number) {
  const user = await settings();
  const a = await own(user, id);
  const done = await sql`update payment_accounts set state = 'disabled', updated_at = now() where id = ${id} and school_id = ${user.schoolId} and state = 'enabled'`;
  if (done.count) await record(user, "disabled", a);
  redirect(`${HOME}?disabled=${id}`);
}

/** Starts a replacement with the current details filled in. The current account stays in use until the replacement is enabled. */
export async function editAccount(id: number) {
  const user = await settings();
  const a = await own(user, id);
  if (a.state === "draft") redirect(step(id, "details"));
  if (a.state === "archived") redirect(`${HOME}/${id}?error=locked`);
  const [made] = await sql<{ id: number }[]>`insert into payment_accounts (school_id, kind, provider, environment, label, details, merchant_id, secrets, replaces_id, created_by)
    select school_id, kind, provider, environment, label, details, merchant_id, secrets, id, ${user.id} from payment_accounts where id = ${id}
    on conflict (replaces_id) where state = 'draft' and replaces_id is not null do nothing returning id`;
  if (made) await record(user, "replacement_started", a, { draft: made.id }, "info");
  const [open] = made ? [made] : await sql<{ id: number }[]>`select id from payment_accounts where replaces_id = ${id} and state = 'draft'`;
  redirect(open ? step(open.id, "details") : HOME);
}

export async function deleteDraft(id: number) {
  const user = await settings();
  const a = await own(user, id);
  const done = await sql`delete from payment_accounts where id = ${id} and school_id = ${user.schoolId} and state = 'draft'`;
  if (done.count) await record(user, "draft_deleted", a, {}, "info");
  redirect(`${HOME}?deleted=1`);
}
