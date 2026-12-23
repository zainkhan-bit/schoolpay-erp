"use client";

import { useRouter } from "next/navigation";
import { useActionState, useCallback, useEffect, useRef, useState } from "react";
import { openUpload, runImport, uploadFile, type Progress, type UploadState } from "@/lib/actions/import";
import { MAX_TOGETHER } from "@/lib/upload-rules";
import { Button } from "../ui/button";
import { FileInput } from "../ui/file-input";
import { Label, Notice } from "../ui/form";
import { SubmitButton } from "../ui/submit";

export function UploadForm({ replace = null, label = "Upload and check" }: { replace?: number | null; label?: string }) {
  const [state, action] = useActionState<UploadState, FormData>(uploadFile.bind(null, replace), undefined);
  return (
    <form action={action} className="space-y-3">
      {state?.error && <Notice tone="coral">{state.error}</Notice>}
      <div><Label htmlFor="file">Excel (.xlsx) or CSV file, up to 4 MB</Label>
        <FileInput id="file" name="file" maxEach={MAX_TOGETHER} required accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="block w-full rounded-12 border border-line bg-paper p-2 text-[13px]" /></div>
      <SubmitButton pendingText="Reading the file…">{label}</SubmitButton>
    </form>
  );
}

/** A file that was still being scanned when it was uploaded, and is clean now. */
export function OpenUpload({ id }: { id: number }) {
  const [state, action] = useActionState<UploadState>(openUpload.bind(null, id), undefined);
  return <form action={action}>{state?.error && <Notice tone="coral">{state.error}</Notice>}<SubmitButton size="sm" pendingText="Reading the file…">Continue</SubmitButton></form>;
}

/** Runs the import piece by piece. Closing the page only pauses it: opening it again goes on with the next line. */
export function ImportRunner({ id, total, imported, started, auto }: { id: number; total: number; imported: number; started: boolean; auto: boolean }) {
  const router = useRouter(), running = useRef(false);
  const [progress, setProgress] = useState<Progress>(null), [state, setState] = useState<"idle" | "running" | "stopped">("idle");
  const start = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setState("running");
    try {
      for (;;) {
        const p = await runImport(id);
        if (p) setProgress(p);
        if (!p || !p.ready) break;
      }
      setState("idle");
      router.replace(`/move-from-excel/${id}`);
      router.refresh();
    } catch { setState("stopped"); } finally { running.current = false; }
  }, [id, router]);
  useEffect(() => { if (auto) void Promise.resolve().then(start); }, [auto, start]);
  const done = progress?.imported ?? imported, all = progress?.total ?? total;
  return (
    <div className="space-y-3">
      <progress value={done} max={Math.max(1, all)} aria-label="Import progress" className="h-3 w-full accent-[var(--color-brand)]" />
      <p role="status" className="text-[13px] text-ink">{done} of {all} lines imported{progress?.failed ? `, ${progress.failed} failed` : ""}.</p>
      {state === "stopped" && <Notice tone="amber">The connection was lost. Everything imported so far is safe. Choose Continue to go on with the next line.</Notice>}
      <Button type="button" onClick={start} disabled={state === "running"} aria-busy={state === "running"}>{state === "running" ? "Importing…" : started || state === "stopped" ? "Continue the import" : "Start the import"}</Button>
    </div>
  );
}
