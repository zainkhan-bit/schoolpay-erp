"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

const subscribe = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

/** Warns when the browser loses its connection, so nobody assumes a change was saved. */
export function ConnectionBanner() {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  if (online) return null;
  return (
    <div role="alert" className="no-print sticky top-0 z-50 bg-coral-soft px-4 py-2 text-center text-[12px] font-bold text-[#a23b22]">
      You are offline. Changes can’t be saved until you reconnect. <Link href="/offline" className="underline">What to do</Link>
    </div>
  );
}
