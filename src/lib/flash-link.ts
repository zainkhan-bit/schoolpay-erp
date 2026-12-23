import "server-only";
import { cookies } from "next/headers";

const NAME = "sp_link";
/**
 * A one-time sign-in link for the person who made it, kept out of the address bar, the browser history and the server logs.
 * Only their browser can read it, for five minutes, on pages of the record it belongs to.
 */
export async function keepLink(about: string, link: string) {
  (await cookies()).set(NAME, JSON.stringify({ about, link }), { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 300 });
}
export async function keptLink(about: string): Promise<string | null> {
  try {
    const kept = JSON.parse((await cookies()).get(NAME)?.value ?? "null");
    return kept?.about === about && typeof kept.link === "string" && kept.link.startsWith("/") && !kept.link.startsWith("//") ? kept.link : null;
  } catch { return null; }
}
