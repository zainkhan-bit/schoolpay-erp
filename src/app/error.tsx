"use client";

import Link from "next/link";
import { useEffect } from "react";
import { ERROR_FLAG } from "@/lib/client-flags";

export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
    try { sessionStorage.setItem(ERROR_FLAG, String(Date.now())); } catch {}
  }, [error]);
  return (
    <main id="main" className="flex min-h-[70vh] items-center justify-center px-4">
      <div className="max-w-[440px] rounded-16 border border-line bg-paper p-8 text-center shadow-card">
        <p className="text-[11px] font-bold text-coral-ink">ERROR 500</p>
        <h1 className="mt-2 text-[26px] font-bold text-ink">{error.digest === "BUSY" ? "SchoolPay is very busy" : "Something went wrong"}</h1>
        <p className="mt-2 text-[12px] text-muted">Nothing you entered was lost. Try again, and if it keeps happening, tell your administrator{error.digest && error.digest !== "BUSY" ? ` and quote reference ${error.digest}` : ""}.</p>
        <div className="mt-6 flex justify-center gap-3">
          <button onClick={() => retry()} className="inline-flex h-[42px] items-center rounded-12 border border-brand bg-brand px-4 text-[12px] font-bold text-paper">Try again</button>
          <Link href="/" className="inline-flex h-[42px] items-center rounded-12 border border-line bg-paper px-4 text-[12px] font-bold text-ink">Go home</Link>
        </div>
      </div>
    </main>
  );
}
