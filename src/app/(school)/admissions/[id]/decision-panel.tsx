"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import type { ApplicationStatus } from "@/lib/data/admissions";

type Mode = ApplicationStatus | "writing_request";

/**
 * "Application decision" card. Decisions are kept in local state for now;
 * wire `onApprove` / `onRequestChanges` to a server action once the backend exists.
 */
export function DecisionPanel({
  applicationId,
  studentName,
  initialStatus,
  ready,
}: {
  applicationId: string;
  studentName: string;
  initialStatus: ApplicationStatus;
  ready: boolean;
}) {
  const [mode, setMode] = useState<Mode>(initialStatus);
  const [note, setNote] = useState("");
  const noteId = useId();

  return (
    <Card className="px-[19px] pt-[19px] pb-[19px]" aria-live="polite">
      <CardTitle>Application decision</CardTitle>

      {mode === "pending" && (
        <>
          <p className="mt-2 text-[11px] text-muted">
            {ready
              ? "All mandatory checks are complete."
              : "Complete the verification checklist before approving."}
          </p>
          <div className="mt-[27px] grid grid-cols-2 gap-3">
            <Button disabled={!ready} onClick={() => setMode("approved")}>
              Approve &amp; enroll
            </Button>
            <Button variant="secondary" onClick={() => setMode("writing_request")}>
              Request changes
            </Button>
          </div>
        </>
      )}

      {mode === "writing_request" && (
        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim()) setMode("changes_requested");
          }}
        >
          <label htmlFor={noteId} className="text-[10px] font-bold text-muted">
            WHAT SHOULD THE GUARDIAN CHANGE?
          </label>
          <textarea
            id={noteId}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            required
            className="mt-2 w-full resize-none rounded-12 border border-line bg-canvas px-3 py-2 text-[12px] text-ink outline-none focus:border-brand"
            placeholder="e.g. Upload a clearer copy of the birth certificate"
          />
          <div className="mt-2 grid grid-cols-2 gap-3">
            <Button type="submit" disabled={!note.trim()}>
              Send request
            </Button>
            <Button type="button" variant="secondary" onClick={() => setMode("pending")}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {mode === "approved" && (
        <Outcome
          title={`${studentName} is approved and enrolled.`}
          detail={`${applicationId} moved to Students. The guardian will be notified.`}
          onUndo={() => setMode("pending")}
        />
      )}

      {mode === "changes_requested" && (
        <Outcome
          title="Changes requested from the guardian."
          detail={note ? `“${note.trim()}”` : "The application is back with the guardian."}
          onUndo={() => setMode("pending")}
        />
      )}
    </Card>
  );
}

function Outcome({
  title,
  detail,
  onUndo,
}: {
  title: string;
  detail: string;
  onUndo: () => void;
}) {
  return (
    <div className="mt-3 rounded-12 bg-mint px-[14px] py-3">
      <p className="text-[12px] font-bold text-brand">{title}</p>
      <p className="mt-1 text-[11px] text-ink">{detail}</p>
      <button
        type="button"
        onClick={onUndo}
        className="mt-2 text-[11px] font-bold text-brand underline underline-offset-2"
      >
        Undo
      </button>
    </div>
  );
}
