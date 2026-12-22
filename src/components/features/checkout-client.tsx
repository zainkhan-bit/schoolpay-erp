"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { openCheckout, refreshAttempt } from "@/lib/actions/checkout";

/** Fetches the signed form and posts it to the provider's hosted page. The form is never part of this page's HTML. */
export function HostedRedirect({ invoice, intent, provider, statusHref }: { invoice: string; intent: string; provider: string; statusHref: string }) {
  const form = useRef<HTMLFormElement>(null);
  const started = useRef(false);
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const go = async () => {
    setFailed(false);
    try {
      const checkout = await openCheckout(invoice, intent);
      if (checkout.kind !== "form") return router.replace(statusHref);
      const el = form.current!;
      el.action = checkout.action;
      el.replaceChildren(...Object.entries(checkout.fields).map(([name, value]) => Object.assign(document.createElement("input"), { type: "hidden", name, value })));
      el.submit();
    } catch {
      setFailed(true);
    }
  };
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void go();
  });
  return (
    <div aria-live="polite">
      <form ref={form} method="post" />
      {failed
        ? <div className="space-y-3"><p role="alert" className="text-[13px] text-coral-ink">We couldn’t open {provider}. Check your connection and try again. Nothing was charged.</p><Button type="button" onClick={go}>Try again</Button></div>
        : <p className="text-[13px] text-muted">Taking you to {provider}…</p>}
    </div>
  );
}

/** While a payment is open, asks for its status every few seconds, less often as time passes, and refreshes the page when it changes. */
export function StatusPoll({ invoice, intent, status }: { invoice: string; intent: string; status: string }) {
  const router = useRouter();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>, tries = 0, stopped = false;
    const next = () => { timer = setTimeout(tick, tries < 6 ? 12_000 : tries < 20 ? 30_000 : 120_000); };
    const tick = async () => {
      tries++;
      const now = document.hidden ? null : await refreshAttempt(invoice, intent).catch(() => null);
      if (stopped) return;
      if (now && now.status !== status) router.refresh();
      else if (tries < 60) next();
    };
    next();
    return () => { stopped = true; clearTimeout(timer); };
  }, [invoice, intent, status, router]);
  return null;
}
