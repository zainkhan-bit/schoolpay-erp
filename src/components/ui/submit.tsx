"use client";

import { useFormStatus } from "react-dom";
import { Button } from "./button";
import { useContext, type ComponentProps } from "react";
import { FormPending } from "./action-form";

/** Submit button that disables itself while its form's server action runs. */
export function SubmitButton({ children, pendingText, ...props }: ComponentProps<typeof Button> & { pendingText?: string }) {
  const status = useFormStatus();
  const inActionForm = useContext(FormPending);
  const pending = status.pending || inActionForm;
  return (
    <Button type="submit" {...props} disabled={pending || props.disabled} aria-busy={pending}>
      {pending ? (pendingText ?? "Saving…") : children}
    </Button>
  );
}
