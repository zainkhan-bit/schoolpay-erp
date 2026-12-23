import "server-only";
import { patient } from "./db";
import { isBusy, Lane } from "./lane";

declare global {
  var __schoolpayHeavy: Lane | undefined;
}

/**
 * Exports, PDFs, bulk printing and batch runs share a few places per server process. However many people press "Export" at once,
 * most database connections stay free for attendance, fee collection and callbacks.
 */
const heavy = (globalThis.__schoolpayHeavy ??= new Lane("exports and batch work", Number(process.env.HEAVY_AT_ONCE) || 2, 15_000, 20));
export const heavyWork = <T>(fn: () => T | PromiseLike<T>): Promise<T> => heavy.run(() => patient(fn));

const page = (title: string, text: string) => new Response(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font-family:Arial,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#172b33"><h1 style="font-size:1.4rem">${title}</h1><p>${text}</p>`,
  { status: 503, headers: { "content-type": "text/html; charset=utf-8", "retry-after": "20", "cache-control": "no-store" } });

/** A download route that waits for a place, and says so in plain words when none comes free. */
export function bounded<A extends unknown[]>(handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try { return await heavyWork(() => handler(...args)); } catch (e) {
      if (isBusy(e)) return page("Many files are being prepared", "Nothing is wrong with your data. Go back and try again in about 20 seconds.");
      throw e;
    }
  };
}

/** A provider's callback: 503 asks it to send the same message again, and our own recheck finds the payment in any case. */
export function callback<A extends unknown[]>(handler: (...args: A) => Promise<Response>, forPeople = false) {
  return async (...args: A): Promise<Response> => {
    try { return await handler(...args); } catch (e) {
      if (!isBusy(e)) throw e;
      return forPeople ? page("Your payment is being checked", "SchoolPay is very busy. Don’t pay again. Open Fees in a few minutes: the payment appears there as soon as the provider has confirmed it.")
        : Response.json({ error: "busy" }, { status: 503, headers: { "retry-after": "30" } });
    }
  };
}
