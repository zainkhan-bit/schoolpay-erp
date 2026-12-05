"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { messageGuardians, type BulkMessageState } from "@/app/(app)/admin/students/actions";
import { ActionForm } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { FormField, Input, Notice, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { STUDENT_BULK_FORM } from "@/lib/ids";

const BULK_FORM = STUDENT_BULK_FORM;

const boxes = () => Array.from(document.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name=ids][form=${BULK_FORM}]`));

/** "Select all on this page" box for the table header. */
export function SelectAllStudents() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const sync = () => {
      const all = boxes();
      const on = all.filter((b) => b.checked).length;
      if (!ref.current) return;
      ref.current.checked = all.length > 0 && on === all.length;
      ref.current.indeterminate = on > 0 && on < all.length;
    };
    document.addEventListener("change", sync);
    sync();
    return () => document.removeEventListener("change", sync);
  }, []);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label="Select every student on this page"
      className="size-4 accent-brand"
      onChange={(e) => {
        for (const b of boxes()) b.checked = e.target.checked;
        document.dispatchEvent(new Event("change"));
      }}
    />
  );
}

/**
 * Bulk actions for the student directory: appears once students are ticked, and acts on all of them at once
 * (message their families, export a CSV, or clear the selection).
 */
export function StudentBulkBar() {
  const [ids, setIds] = useState<string[]>([]);
  const [state, action] = useActionState<BulkMessageState, FormData>(messageGuardians, undefined);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const sync = () => setIds(boxes().filter((b) => b.checked).map((b) => b.value));
    document.addEventListener("change", sync);
    sync();
    return () => document.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!state?.ok) return;
    dialog.current?.querySelector("form")?.reset();
    dialog.current?.close();
  }, [state]);

  const clear = () => { for (const b of boxes()) b.checked = false; document.dispatchEvent(new Event("change")); };
  const exportHref = `/admin/students/export?ids=${ids.join(",")}`;

  return (
    <>
      {/* the row checkboxes belong to this (empty) form through their form= attribute */}
      <form id={BULK_FORM} hidden />
      {state?.ok && <div className="mt-3"><Notice>{state.ok}</Notice></div>}
      {ids.length > 0 && (
        <div role="region" aria-label="Bulk actions" className="anim-fade-down sticky top-2 z-20 mt-3 flex flex-wrap items-center gap-2 rounded-12 border border-brand bg-mint px-4 py-2">
          <p className="mr-auto text-[12px] font-bold text-brand-dark">{ids.length} selected</p>
          <Button size="sm" variant="secondary" type="button" onClick={() => dialog.current?.showModal()}>Message guardians</Button>
          <a href={exportHref} download className="inline-flex h-8 items-center rounded-12 border border-line bg-paper px-3 text-[11px] font-bold text-ink hover:bg-canvas">Export CSV</a>
          <Button size="sm" variant="ghost" type="button" onClick={clear}>Clear</Button>
        </div>
      )}
      <dialog
        ref={dialog}
        aria-label="Message guardians"
        className="anim-pop m-auto w-[min(480px,calc(100vw-32px))] rounded-16 border border-line bg-paper p-6 text-ink shadow-card backdrop:bg-ink/40"
      >
        <p className="text-[16px] font-bold">Message {ids.length} {ids.length === 1 ? "family" : "families"}</p>
        <p className="mt-1 text-[12px] text-muted">Goes to each selected student’s guardian in Messages, with an app notification. Siblings’ families get it once.</p>
        <ActionForm action={action} draftKey="bulk-guardian-message" className="mt-4 space-y-3">
          {ids.map((id) => <input key={id} type="hidden" name="ids" value={id} />)}
          {state?.error && <Notice tone="coral">{state.error}</Notice>}
          <FormField label="Subject" name="subject"><Input id="bulk-subject" name="subject" maxLength={120} placeholder="Optional" /></FormField>
          <FormField label="Message" name="body"><Textarea id="bulk-body" name="body" rows={4} required minLength={2} maxLength={2000} /></FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => dialog.current?.close()}>Cancel</Button>
            <SubmitButton pendingText="Sending…">Send</SubmitButton>
          </div>
        </ActionForm>
      </dialog>
    </>
  );
}
