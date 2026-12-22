"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { ERROR_FLAG } from "@/lib/client-flags";


/**
 * Graceful error recovery inside the workspace: the sidebar stays, the person is told their work is safe,
 * and Retry re-fetches just this page. Offline failures say so and retry by themselves once back online.
 */
export default function SegmentError({ error, retry }: { error: unknown; retry: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [offline, setOffline] = useState(false);
  const digest = error instanceof Error && "digest" in error ? String((error as { digest?: string }).digest ?? "") : "";

  const busy = digest === "BUSY";

  useEffect(() => {
    console.error(error);
    try { sessionStorage.setItem(ERROR_FLAG, String(Date.now())); } catch {}
    const check = () => setOffline(!navigator.onLine);
    check();
    const back = () => { setOffline(false); start(() => retry()); };
    window.addEventListener("offline", check);
    window.addEventListener("online", back);
    return () => { window.removeEventListener("offline", check); window.removeEventListener("online", back); };
  }, [error, retry]);

  return (
    <div role="alert" className="anim-fade-down mx-auto mt-10 max-w-[520px]">
      <div className="flex items-start gap-3 rounded-16 border border-coral bg-coral-soft p-5">
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-coral-ink text-[14px] font-bold text-paper">!</span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold text-ink">{offline ? "You’re offline" : busy ? "SchoolPay is very busy" : "Couldn’t finish that"}</p>
          <p className="mt-1 text-[12px] text-[#7a2e1d]">
            {offline
              ? "Your work is safe. We’ll try again as soon as your connection is back."
              : busy ? "Wait a few seconds, then retry. If you were saving something, look first whether it is already there."
              : "Your work is safe: unsaved form drafts are kept on this device. Check your connection and try again."}
            {digest && !busy && <> Reference <span className="font-mono">{digest}</span>.</>}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => start(() => retry())}
              disabled={pending}
              className="inline-flex h-9 items-center rounded-12 border border-brand bg-brand px-4 text-[12px] font-bold text-paper disabled:opacity-60"
            >
              {pending ? "Retrying…" : "Retry"}
            </button>
            <button type="button" onClick={() => router.back()} className="inline-flex h-9 items-center rounded-12 border border-line bg-paper px-4 text-[12px] font-bold text-ink">Go back</button>
          </div>
        </div>
      </div>
    </div>
  );
}
