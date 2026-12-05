"use client";

import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Button } from "./button";

/**
 * Destructive action protection: the button opens a confirmation dialog instead of submitting.
 * Must sit inside the form it submits; "Confirm" submits that form (with this button's formAction, if any).
 * With `typeToConfirm`, the confirm button stays disabled until that word is typed.
 */
export function ConfirmButton({
  children,
  title,
  body,
  confirmLabel = "Delete",
  typeToConfirm,
  formAction,
  variant = "ghost",
  size = "sm",
  className = "",
  ...props
}: Omit<ComponentProps<typeof Button>, "type" | "onClick"> & {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  typeToConfirm?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = !typeToConfirm || typed.trim().toUpperCase() === typeToConfirm.toUpperCase();
  const close = () => { dialog.current?.close(); setTyped(""); };

  return (
    <>
      <Button
        {...props}
        type="button"
        variant={variant}
        size={size}
        className={variant === "ghost" ? `text-coral-ink hover:bg-coral-soft ${className}` : className}
        onClick={() => { setBusy(false); dialog.current?.showModal(); }}
      >
        {children}
      </Button>
      <dialog
        ref={dialog}
        role="alertdialog"
        aria-label={title}
        className="anim-pop m-auto w-[min(420px,calc(100vw-32px))] rounded-16 border border-line bg-paper p-6 text-left text-ink shadow-card backdrop:bg-ink/40"
        onClick={(e) => { if (e.target === dialog.current) close(); }}
        onClose={() => setTyped("")}
      >
        <div className="flex items-start gap-3">
          <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-coral-soft text-[16px] font-bold text-coral-ink">!</span>
          <div className="min-w-0 whitespace-normal">
            <p className="text-[16px] font-bold text-ink">{title}</p>
            <div className="mt-1 text-[12px] font-normal text-muted">{body ?? "This can’t be undone."}</div>
          </div>
        </div>
        {typeToConfirm && (
          <label className="mt-4 block text-[11px] font-bold text-muted">
            Type <span className="font-mono text-ink">{typeToConfirm}</span> to confirm
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              className="mt-1 h-10 w-full rounded-12 border border-line px-3 text-[13px] text-ink outline-none focus:border-brand"
            />
          </label>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={close} autoFocus>Cancel</Button>
          <Button
            type="submit"
            variant="danger"
            size="sm"
            formAction={formAction}
            formNoValidate
            disabled={!ready || busy}
            onClick={(e) => {
              // let the submit go out first, then close; block a second click
              const form = e.currentTarget.form;
              if (!form) return;
              setTimeout(() => { setBusy(true); dialog.current?.close(); }, 0);
            }}
          >
            {confirmLabel}
          </Button>
        </div>
      </dialog>
    </>
  );
}
