import { NextResponse, type NextRequest } from "next/server";
import { contentPolicy } from "@/lib/csp";

/**
 * Gives every request a reference that is in the answer, the log and the stored error. One sent by the caller is not trusted.
 * It also gives every answer its own content policy. Next.js reads the nonce from the request and puts it on its scripts.
 */
export function proxy(request: NextRequest) {
  const id = crypto.randomUUID(), headers = new Headers(request.headers);
  const policy = contentPolicy(crypto.randomUUID().replaceAll("-", ""));
  headers.set("x-request-id", id);
  headers.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("x-request-id", id);
  response.headers.set("content-security-policy", policy);
  return response;
}
export const config = { matcher: "/((?!_next/|favicon|icon|.*\\.(?:png|svg|ico|jpg|webp|css|js|txt)$).*)" };
