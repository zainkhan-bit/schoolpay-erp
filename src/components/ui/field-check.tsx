"use client";

import { useEffect, useRef, useState } from "react";

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** A friendly message for a control's failed browser constraint, or "" when it is valid. */
export function messageFor(el: Pick<Control, "validity" | "validationMessage" | "title" | "tagName" | "type"> & { minLength?: number; maxLength?: number }, label: string) {
  const v = el.validity;
  if (v.valid) return "";
  const what = label.toLowerCase();
  if (v.valueMissing) return el.tagName === "SELECT" || el.type === "date" ? `Choose ${what}.` : `Enter ${what}.`;
  if (v.typeMismatch && el.type === "email") return "Enter a valid email address, like name@example.com.";
  if (v.typeMismatch && el.type === "url") return "Enter a full web address, starting with https://.";
  if (v.patternMismatch && el.title) return el.title;
  if (v.tooShort && el.minLength) return `Use at least ${el.minLength} characters.`;
  if (v.tooLong && el.maxLength) return `Use at most ${el.maxLength} characters.`;
  return el.validationMessage;
}

/**
 * Smart form validation: checks its field when the person leaves it (not while they type), then
 * re-checks on every keystroke once an error is shown, so the message clears the moment it's fixed.
 */
export function FieldCheck({ name, label }: { name: string; label: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const box = ref.current?.parentElement;
    const el = box?.querySelector<Control>(`[name="${CSS.escape(name)}"]`) ?? box?.querySelector<Control>("input, select, textarea");
    if (!el || el.type === "hidden" || el.type === "checkbox" || el.type === "radio") return;
    let touched = false;
    const id = `${name}-check`;
    const show = () => {
      const m = el.disabled ? "" : messageFor(el, label);
      setMsg(m);
      if (m) {
        el.setAttribute("aria-invalid", "true");
        if (!(el.getAttribute("aria-describedby") ?? "").includes(id)) el.setAttribute("aria-describedby", `${el.getAttribute("aria-describedby") ?? ""} ${id}`.trim());
      } else if (touched) el.removeAttribute("aria-invalid");
    };
    const onBlur = () => { if (el.value !== "" || touched) { touched = true; show(); } };
    const onInput = () => { if (touched) show(); };
    const onInvalid = () => { touched = true; show(); };
    el.addEventListener("blur", onBlur);
    el.addEventListener("input", onInput);
    el.addEventListener("change", onInput);
    el.addEventListener("invalid", onInvalid);
    const form = el.form;
    // forms with noValidate skip the browser check, so check every field when they're submitted
    const onSubmit = () => { touched = true; show(); };
    form?.addEventListener("submit", onSubmit, true);
    return () => {
      el.removeEventListener("blur", onBlur);
      el.removeEventListener("input", onInput);
      el.removeEventListener("change", onInput);
      el.removeEventListener("invalid", onInvalid);
      form?.removeEventListener("submit", onSubmit, true);
    };
  }, [name, label]);

  return (
    <p ref={ref} id={`${name}-check`} aria-live="polite" className={msg ? "mt-1 text-[11px] font-bold text-[#a23b22]" : "sr-only"}>
      {msg}
    </p>
  );
}
