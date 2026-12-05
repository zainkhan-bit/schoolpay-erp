"use client";

import Form from "next/form";
import { useEffect, useRef, type ComponentProps } from "react";

/** Calls `fn` once calls stop for `wait` ms. */
export function debounce<A extends unknown[]>(fn: (...args: A) => void, wait: number) {
  let t: ReturnType<typeof setTimeout> | undefined;
  const run = (...args: A) => { clearTimeout(t); t = setTimeout(() => fn(...args), wait); };
  run.cancel = () => clearTimeout(t);
  return run;
}

/**
 * Search-as-you-type filter bar: text boxes apply 400 ms after typing stops (debounced, so the
 * server isn't asked on every keystroke), dropdowns apply at once, and the page updates in place
 * without adding a history entry per keystroke. The submit button still works without JavaScript.
 */
export function FilterForm({ action, children, wait = 400, ...props }: Omit<ComponentProps<typeof Form>, "action"> & { action: string; wait?: number }) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const form = ref.current;
    if (!form) return;
    const submit = debounce(() => {
      // a new search starts again from page 1
      const page = form.elements.namedItem("page") as HTMLInputElement | null;
      if (page) page.value = "1";
      form.requestSubmit();
    }, wait);
    const onInput = (e: Event) => { if ((e.target as HTMLElement).tagName === "INPUT") submit(); };
    const onChange = (e: Event) => { if ((e.target as HTMLElement).tagName === "SELECT") { submit.cancel(); form.requestSubmit(); } };
    form.addEventListener("input", onInput);
    form.addEventListener("change", onChange);
    return () => { submit.cancel(); form.removeEventListener("input", onInput); form.removeEventListener("change", onChange); };
  }, [wait]);
  return <Form ref={ref} action={action} replace scroll={false} role="search" {...props}>{children}</Form>;
}
