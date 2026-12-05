"use client";

import { createContext, useTransition, type ComponentProps } from "react";

/** True while an ActionForm's action runs, for SubmitButton (useFormStatus only sees plain form actions). */
export const FormPending = createContext(false);

/**
 * A form for useActionState actions that keeps what the person typed when the server sends back errors.
 * React 19 resets a form after a plain `action` finishes, which would wipe every field on a validation error.
 */
export function ActionForm({ action, children, ...props }: Omit<ComponentProps<"form">, "action" | "onSubmit"> & { action: (data: FormData) => void }) {
  const [pending, start] = useTransition();
  return (
    <form
      {...props}
      onSubmit={(ev) => {
        ev.preventDefault();
        if (pending) return;
        const submitter = (ev.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
        const data = new FormData(ev.currentTarget, submitter);
        start(() => action(data));
      }}
    >
      <FormPending.Provider value={pending}>{children}</FormPending.Provider>
    </form>
  );
}
