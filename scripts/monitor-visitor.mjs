// How the outside checks visit SchoolPay: a small browser and the sign-in. Used by monitor.mjs and upload-check.mjs.
import { workflowToken } from "./workflow-token.mjs";

export class Failure extends Error { constructor(message, reference) { super(message); this.reference = reference; } }

/** A tiny browser: keeps cookies and follows redirects, so an unexpected trip back to sign-in is noticed. */
export function visitor(config) {
  const jar = new Map();
  return async function open(path, { raw, ...init } = {}) {
    let url = new URL(path, config.url), options = init;
    for (let hop = 0; hop < 6; hop++) {
      const res = await fetch(url, { ...options, redirect: "manual", signal: AbortSignal.timeout(config.timeout), headers: { "user-agent": "SchoolPay-monitor", ...options.headers, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } });
      for (const line of res.headers.getSetCookie()) { const [, k, v] = line.match(/^([^=]+)=([^;]*)/) ?? []; if (k) jar.set(k, v); }
      const next = res.headers.get("location");
      if (!next || res.status < 300 || res.status > 399) return { status: res.status, path: url.pathname, ...(raw ? { bytes: Buffer.from(await res.arrayBuffer()) } : { text: await res.text() }), reference: res.headers.get("x-request-id") ?? "" };
      await res.body?.cancel();
      url = new URL(next, url);
      options = {};
    }
    throw new Failure("Too many redirects");
  };
}

const decode = (v) => v.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** A form's hidden fields, which Next.js needs to know the action when a form is sent without JavaScript. */
export function hiddenFields(form) {
  const body = new FormData();
  for (const [tag] of form.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) body.append(decode(tag.match(/ name="([^"]*)"/)?.[1] ?? ""), decode(tag.match(/ value="([^"]*)"/)?.[1] ?? ""));
  return body;
}

/** Signs in through the real form. Next.js accepts it without JavaScript when its hidden fields are sent along. */
export async function signIn(config, who, password, email = `${who}@monitor.schoolpay.invalid`) {
  const open = visitor(config), page = await open("/login"), form = page.text.match(/<form[\s\S]*?name="password"[\s\S]*?<\/form>/)?.[0];
  if (page.status !== 200 || !form) throw new Failure(page.status === 200 ? "showed no sign-in form" : `answered ${page.status}`, page.reference);
  const body = hiddenFields(form);
  body.set("email", email);
  body.set("password", password);
  const home = await open("/login", { method: "POST", body, headers: { origin: new URL(config.url).origin } });
  if (home.status !== 200 || home.path !== `/${who}`) throw new Failure(home.path.startsWith("/login") ? "did not accept the monitoring account" : `answered ${home.status}`, home.reference);
  return open;
}

/** Inside GitHub's workflow: a new password for the two synthetic accounts, which SchoolPay makes and nobody stores. */
export async function freshPassword(config) {
  const res = await fetch(`${config.url}/api/monitor/accounts`, { method: "POST", headers: { authorization: `Bearer ${await workflowToken()}` }, signal: AbortSignal.timeout(config.timeout) });
  if (res.status === 404) throw new Failure("the synthetic school is missing (npm run monitor:setup)", res.headers.get("x-request-id"));
  if (res.status !== 200) throw new Failure(`answered ${res.status}`, res.headers.get("x-request-id"));
  return (await res.json()).password;
}
