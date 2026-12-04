import { NextResponse } from "next/server";
import { destroySession } from "@/lib/auth";

/** Sign out. POST from the confirmation page; a plain GET shows the confirmation first. */
export async function POST(request: Request) {
  await destroySession();
  return NextResponse.redirect(new URL("/login?signedout=1", request.url), { status: 303 });
}

export async function GET(request: Request) {
  return NextResponse.redirect(new URL("/sign-out", request.url), { status: 303 });
}
