"use client";

import { useOptimistic, useRef } from "react";
import { Button } from "@/components/ui/button";
import { FormField, Textarea } from "@/components/ui/form";

type Msg = { id: number | string; mine: boolean; subject: string; body: string; created_at: string; sending?: boolean };

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * A conversation with optimistic replies: the reply shows in the thread the moment it's sent
 * ("Sending…"), and is swapped for the saved message when the server answers.
 */
export function Conversation({ to, messages, send }: { to: number; messages: Msg[]; send: (form: FormData) => Promise<void> }) {
  const [shown, addPending] = useOptimistic(messages, (list: Msg[], m: Msg) => [...list, m]);
  const form = useRef<HTMLFormElement>(null);
  return (
    <>
      <ol className="mt-4 space-y-3" aria-live="polite">
        {shown.map((m) => (
          <li key={m.id} className={`max-w-[80%] rounded-12 p-3 text-[13px] ${m.mine ? "ml-auto bg-brand text-paper" : "bg-canvas text-ink"} ${m.sending ? "opacity-70" : ""}`}>
            {m.subject && <p className="mb-1 font-bold">{m.subject}</p>}
            <p className="whitespace-pre-wrap">{m.body}</p>
            <p className={`mt-1 text-[10px] ${m.mine ? "text-mint" : "text-muted"}`}>{m.sending ? "Sending…" : when(m.created_at)}</p>
          </li>
        ))}
      </ol>
      <form
        ref={form}
        className="mt-4 space-y-3"
        action={async (data) => {
          const body = String(data.get("body") ?? "").trim();
          if (body) addPending({ id: `pending-${Date.now()}`, mine: true, subject: "", body, created_at: new Date().toISOString(), sending: true });
          await send(data);
        }}
        onKeyDown={(e) => {
          // Ctrl/⌘ + Enter sends
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.current?.requestSubmit(); }
        }}
      >
        <input type="hidden" name="to" value={to} />
        <FormField label="Reply" name="body" hint="(Ctrl + Enter to send)"><Textarea id="body" name="body" rows={3} maxLength={2000} required /></FormField>
        <div className="flex justify-end"><Button>Send</Button></div>
      </form>
    </>
  );
}
