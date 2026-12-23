"use client";

import { startTransition, useActionState, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/form";
import { markUnmarkedPresent } from "@/lib/attendance-core";
import type { RegisterState } from "@/lib/actions/attendance";

type Row = { student_id: number; roll_no: number | null; full_name: string; admission_no: string; status: string | null; time: string | null; note: string };
const OPTIONS = [
  { v: "present", label: "Present", cls: "peer-checked:bg-brand peer-checked:text-paper peer-checked:border-brand" },
  { v: "absent", label: "Absent", cls: "peer-checked:bg-coral peer-checked:text-paper peer-checked:border-coral" },
  { v: "late", label: "Late", cls: "peer-checked:bg-amber peer-checked:text-ink peer-checked:border-amber" },
  { v: "leave", label: "Leave", cls: "peer-checked:bg-blue peer-checked:text-ink peer-checked:border-blue" },
];

export function RegisterForm({ rows, action, disabled }: { rows: Row[]; action: (s: RegisterState, f: FormData) => Promise<RegisterState>; disabled?: boolean }) {
  const [values, setValues] = useState<Record<number, string>>(() => Object.fromEntries(rows.map((r) => [r.student_id, r.status ?? ""])));
  const [baseline, setBaseline] = useState(values);
  const [state, formAction, pending] = useActionState(async (previous: RegisterState, data: FormData) => {
    const result = await action(previous, data);
    if (result?.ok) setBaseline(values);
    return result;
  }, undefined);
  const changed = rows.filter((r) => values[r.student_id] !== baseline[r.student_id]);
  const counts = useMemo(() => {
    const c = { present: 0, absent: 0, late: 0, leave: 0, missing: 0 };
    for (const r of rows) {
      const v = values[r.student_id];
      if (v && v in c) c[v as keyof typeof c]++;
      else c.missing++;
    }
    return c;
  }, [values, rows]);

  return (
    // Submit by hand: a plain form action makes React reset the radios after saving, so a second save would send nothing.
    <form
      onSubmit={(ev) => {
        ev.preventDefault();
        if (pending || !changed.length) return;
        const data = new FormData();
        for (const { student_id: id } of changed) {
          data.set(`s_${id}`, values[id]);
          data.set(`b_${id}`, baseline[id]);
        }
        startTransition(() => formAction(data));
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[18px] font-bold text-ink">Student register</h2>
          <p className="mt-1 text-[11px] text-muted">Choose a status for each student, then save. {counts.missing ? `${counts.missing} not marked yet.` : "Everyone is marked."}</p>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" disabled={disabled || pending || !counts.missing} onClick={() => setValues(markUnmarkedPresent)}>
            Mark unmarked present
          </Button>
          <Button type="submit" disabled={disabled || pending || !changed.length} aria-busy={pending}>{pending ? "Saving…" : "Save attendance"}</Button>
        </div>
      </div>
      <div className="mt-3 flex flex-col gap-2" aria-live="polite">
        {changed.length > 0 && <p className="text-xs text-muted">{changed.length} unsaved changes</p>}
        {state?.ok && !changed.length && <Notice>{state.ok}</Notice>}
        {state?.error && <Notice tone="coral">{state.error}</Notice>}
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-[12px] sm:min-w-[640px]">
          <thead className="hidden sm:table-header-group">
            <tr className="border-b border-line bg-canvas sm:table-row text-left text-[10px] font-bold text-muted uppercase">
              <th className="px-3 py-3">Roll</th><th className="px-3">Student</th><th className="px-3">Admission</th><th className="px-3">Status</th><th className="px-3">Time</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.student_id} className="grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-y-2 border-b border-line py-3 sm:table-row sm:py-0">
                <td className="px-1 sm:h-[50px] sm:px-3 font-bold text-muted">{String(r.roll_no ?? "").padStart(2, "0")}</td>
                <td className="px-1 text-[14px] font-bold text-ink sm:px-3 sm:text-[12px]">{r.full_name}</td>
                <td className="hidden px-3 text-muted sm:table-cell">{r.admission_no}</td>
                <td className="order-last col-span-3 sm:order-none sm:px-3">
                  <fieldset className="flex gap-2 sm:gap-1" disabled={disabled || pending}>
                    <legend className="sr-only">Status for {r.full_name}</legend>
                    {OPTIONS.map((o) => (
                      <label key={o.v} className="relative flex-1 sm:flex-none">
                        <input
                          type="radio"
                          name={`s_${r.student_id}`}
                          value={o.v}
                          checked={values[r.student_id] === o.v}
                          onChange={() => setValues((v) => ({ ...v, [r.student_id]: o.v }))}
                          className="peer sr-only"
                        />
                        <span className={`flex h-11 cursor-pointer items-center justify-center rounded-full border border-line px-[10px] text-[13px] sm:h-7 sm:text-[10px] font-bold text-muted peer-focus-visible:outline-2 peer-focus-visible:outline-brand ${o.cls}`}>
                          {o.label}
                        </span>
                      </label>
                    ))}
                  </fieldset>
                </td>
                <td className="px-1 text-muted sm:px-3">{r.time ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[11px] text-muted" aria-live="polite">
        {counts.present} present · {counts.absent} absent · {counts.late} late · {counts.leave} leave
      </p>
    </form>
  );
}
