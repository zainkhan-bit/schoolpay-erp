import "server-only";
import { cookies } from "next/headers";
import { checkToken } from "./auth";

export const MFA_COOKIE = "sp_mfa";
/** Demo mode only (no email provider): holds the emailed code so the page can show it. */
export const DEMO_COOKIE = "sp_mfa_demo";

/** The user waiting at the code step, from the short-lived challenge cookie. */
export async function pendingChallenge() {
  const jar = await cookies();
  const raw = jar.get(MFA_COOKIE)?.value;
  if (!raw) return null;
  let parsed: { c?: string; next?: string };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed.c) return null;
  const res = await checkToken("mfa", parsed.c);
  if (!res.ok) return null;
  const next = parsed.next && parsed.next.startsWith("/") && !parsed.next.startsWith("//") ? parsed.next : "/";
  return { userId: res.userId, challengeId: res.tokenId, next };
}
