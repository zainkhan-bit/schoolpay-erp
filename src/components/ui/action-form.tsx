"use client";

import { createContext, useEffect, useRef, useState, useTransition, type ComponentProps } from "react";
import { ERROR_FLAG } from "@/lib/client-flags";

/** True while an ActionForm's action runs, for SubmitButton (useFormStatus only sees plain form actions). */
export const FormPending = createContext(false);

const SKIP = new Set(["hidden", "password", "file", "submit", "button", "reset", "image"]);
const draftName = (key: string) => `sp:draft:${key}`;

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const fields = (form: HTMLFormElement) =>
  Array.from(form.elements).filter((el): el is Field => "name" in el && !!(el as Field).name && !SKIP.has((el as Field).type));

/** What the person has typed, by field name (checkboxes and radios by checked value). */
export function snapshot(form: HTMLFormElement) {
  const out: Record<string, string | string[]> = {};
  for (const el of fields(form)) {
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
      if (el.checked) out[el.name] = el.type === "checkbox" ? [...((out[el.name] as string[]) ?? []), el.value] : el.value;
    } else out[el.name] = el.value;
  }
  return out;
}

function restore(form: HTMLFormElement, data: Record<string, string | string[]>) {
  for (const el of fields(form)) {
    if (!(el.name in data)) continue;
    const v = data[el.name];
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) el.checked = Array.isArray(v) ? v.includes(el.value) : v === el.value;
    else el.value = String(v);
  }
}

/**
 * A form for useActionState actions that keeps what the person typed when the server sends back errors.
 * React 19 resets a form after a plain `action` finishes, which would wipe every field on a validation error.
 *
 * - `draftKey` turns on autosave: what's typed is kept on this device until the form is saved, and offered back
 *   if the person leaves, loses the tab or the save fails.
 * - Offline submits are held with a "Couldn't save changes" banner and a Retry button instead of failing.
 */
export function ActionForm({ action, children, draftKey, ...props }: Omit<ComponentProps<"form">, "action" | "onSubmit"> & { action: (data: FormData) => void; draftKey?: string }) {
  const [pending, start] = useTransition();
  const form = useRef<HTMLFormElement>(null);
  const held = useRef<FormData | null>(null);
  const submittedAt = useRef(0);
  const [offline, setOffline] = useState(false);
  const [draft, setDraft] = useState<"restored" | "saved" | null>(null);

  const send = (data: FormData) => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      held.current = data;
      setOffline(true);
      return;
    }
    held.current = null;
    setOffline(false);
    submittedAt.current = Date.now();
    start(() => action(data));
  };

  // autosave: restore on open, save shortly after typing stops
  useEffect(() => {
    const el = form.current;
    if (!draftKey || !el) return;
    try {
      const saved = localStorage.getItem(draftName(draftKey));
      if (saved) {
        const parsed = JSON.parse(saved) as { at: number; data: Record<string, string | string[]> };
        // drafts older than 7 days are stale
        if (Date.now() - parsed.at < 7 * 864e5) {
          restore(el, parsed.data);
          // the draft lives in localStorage, which only exists after mount
          // eslint-disable-next-line react-hooks/set-state-in-effect
          setDraft("restored");
        }
        else localStorage.removeItem(draftName(draftKey));
      }
    } catch {}
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        try { localStorage.setItem(draftName(draftKey), JSON.stringify({ at: Date.now(), data: snapshot(el) })); setDraft("saved"); } catch {}
      }, 600);
    };
    el.addEventListener("input", save);
    el.addEventListener("change", save);
    return () => { clearTimeout(timer); el.removeEventListener("input", save); el.removeEventListener("change", save); };
  }, [draftKey]);

  // a finished save that left the form on screen without errors means it worked: drop the draft
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending && draftKey && form.current && !form.current.querySelector('[aria-invalid="true"], [role="alert"]')) {
      try { localStorage.removeItem(draftName(draftKey)); } catch {}
      setDraft(null);
    }
    wasPending.current = pending;
  }, [pending, draftKey]);

  // the form went away mid-save: a redirect (saved) unless an error page caught a failure
  useEffect(() => () => {
    if (!draftKey || !submittedAt.current) return;
    const at = submittedAt.current;
    setTimeout(() => {
      try {
        const failed = Number(sessionStorage.getItem(ERROR_FLAG) ?? 0) >= at;
        if (!failed) localStorage.removeItem(draftName(draftKey));
      } catch {}
    }, 1500);
  }, [draftKey]);

  // resend a held submit once the connection is back
  useEffect(() => {
    if (!offline) return;
    const back = () => { if (held.current) send(held.current); };
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  });

  return (
    <form
      {...props}
      ref={form}
      // Used until the page's JavaScript runs: without it the browser would put every field, a password too, into the address.
      action={action}
      onSubmit={(ev) => {
        ev.preventDefault();
        if (pending) return;
        const submitter = (ev.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
        send(new FormData(ev.currentTarget, submitter));
      }}
    >
      {(offline || draft === "restored") && (
        <div className="no-print col-span-full">
          {offline ? (
            <div role="alert" className="anim-fade-down flex items-center gap-3 rounded-12 border border-coral bg-coral-soft px-4 py-3">
              <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-coral-ink text-[12px] font-bold text-paper">!</span>
              <span className="min-w-0 flex-1 text-[12px]">
                <span className="block font-bold text-ink">Couldn’t save changes</span>
                <span className="block text-[#7a2e1d]">Your work is safe. Check your connection; we’ll send it as soon as you’re back online.</span>
              </span>
              <button type="button" onClick={() => held.current && send(held.current)} className="shrink-0 text-[12px] font-bold text-brand hover:underline">Retry</button>
            </div>
          ) : (
            <p role="status" className="anim-fade-down flex flex-wrap items-center justify-between gap-2 rounded-12 bg-blue-soft px-4 py-3 text-[12px] font-bold text-[#1d4f91]">
              Restored your unsaved draft from this device.
              <button
                type="button"
                className="underline"
                onClick={() => {
                  try { if (draftKey) localStorage.removeItem(draftName(draftKey)); } catch {}
                  form.current?.reset();
                  setDraft(null);
                }}
              >
                Discard draft
              </button>
            </p>
          )}
        </div>
      )}
      <FormPending.Provider value={pending}>{children}</FormPending.Provider>
      {draftKey && draft === "saved" && !offline && (
        <p className="no-print col-span-full text-right text-[10px] text-muted" aria-live="polite">Draft saved on this device</p>
      )}
    </form>
  );
}
