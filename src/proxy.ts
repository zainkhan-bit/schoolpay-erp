import { NextResponse, type NextRequest } from "next/server";

/** Gives every request a reference that is in the answer, the log and the stored error. One sent by the caller is not trusted. */
export function proxy(request: NextRequest) {
  const id = crypto.randomUUID(), headers = new Headers(request.headers);
  headers.set("x-request-id", id);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("x-request-id", id);
  return response;
}
export const config = { matcher: "/((?!_next/|favicon|icon|.*\\.(?:png|svg|ico|jpg|webp|css|js|txt)$).*)" };
