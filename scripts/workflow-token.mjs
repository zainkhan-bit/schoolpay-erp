// The signed statement GitHub gives a running workflow (needs "id-token: write"). SchoolPay checks it in src/lib/github-token.ts.
let kept;
/** @returns {Promise<string>} */
export async function workflowToken() {
  if (kept && Date.now() - kept.at < 120_000) return kept.value;
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: token } = process.env;
  if (!url || !token) throw new Error("This only works inside a GitHub workflow with the permission id-token: write");
  const res = await fetch(`${url}&audience=schoolpay`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`GitHub gave no token (${res.status})`);
  kept = { value: (await res.json()).value, at: Date.now() };
  return kept.value;
}
export const inWorkflow = () => Boolean(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
