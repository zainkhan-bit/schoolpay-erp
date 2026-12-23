import { createPublicKey, verify, type JsonWebKey } from "node:crypto";

/**
 * GitHub gives every workflow run a signed statement of what it is (OpenID Connect). Checking it lets a workflow of this repository call us
 * without a stored secret. Only the named workflow file, started from the main branch, by the schedule or by hand, is accepted.
 */
export const GITHUB = { issuer: "https://token.actions.githubusercontent.com", audience: "schoolpay", repositoryId: "1480226720", ref: "refs/heads/main" } as const;
const EVENTS = ["schedule", "workflow_dispatch"];
type Key = JsonWebKey & { kid?: string };

/** True when `token` is GitHub's statement about `workflow`, for example "monitor.yml". Pure, apart from the clock it is given. */
export function isOurWorkflow(token: string, keys: Key[], workflow: string, now: Date): boolean {
  try {
    const [head, body, signature, ...rest] = token.split("."), part = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
    if (rest.length || !signature) return false;
    const { alg, kid } = part(head), jwk = keys.find((k) => k.kid === kid && k.kty === "RSA");
    if (alg !== "RS256" || !jwk) return false;
    if (!verify("RSA-SHA256", Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(signature, "base64url"))) return false;
    const c = part(body), seconds = now.getTime() / 1000;
    return c.iss === GITHUB.issuer && c.aud === GITHUB.audience && typeof c.exp === "number" && c.exp > seconds && typeof c.nbf === "number" && c.nbf < seconds + 60
      && String(c.repository_id) === GITHUB.repositoryId && c.ref === GITHUB.ref && EVENTS.includes(c.event_name)
      && c.workflow_ref === `${c.repository}/.github/workflows/${workflow}@${GITHUB.ref}` && (c.job_workflow_ref ?? c.workflow_ref) === c.workflow_ref;
  } catch {
    return false;
  }
}

let kept: { keys: Key[]; at: number } | undefined;
/** GitHub's public keys, asked for at most once a minute and otherwise once an hour. */
async function publicKeys(kid: string): Promise<Key[]> {
  const age = kept ? Date.now() - kept.at : Infinity;
  if (kept && (age < 60_000 || (age < 3_600_000 && kept.keys.some((k) => k.kid === kid)))) return kept.keys;
  // The tests have no GitHub; the address can only be changed by whoever runs the website.
  const res = await fetch(process.env.GITHUB_KEYS_URL || `${GITHUB.issuer}/.well-known/jwks`, { signal: AbortSignal.timeout(5000), cache: "no-store" });
  if (!res.ok) throw new Error(`GitHub's keys answered ${res.status}`);
  kept = { keys: ((await res.json()) as { keys: Key[] }).keys, at: Date.now() };
  return kept.keys;
}

export async function fromWorkflow(token: string, workflow: string): Promise<boolean> {
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) || token.length > 8000) return false;
  try {
    const { kid } = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8"));
    return isOurWorkflow(token, await publicKeys(String(kid)), workflow, new Date());
  } catch {
    return false;
  }
}
