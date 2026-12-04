"use client";

import { useActionState, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Notice, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { importStudents, type ImportState } from "../actions";

const sample = `full_name,gender,date_of_birth,class_section,guardian_name,guardian_phone
Sana Tariq,female,2015-04-12,5B,Tariq Mehmood,+92 300 5551234
Ali Raza,male,2016-09-01,4A,Raza Ali,+92 321 5559876`;

export function ImportForm() {
  const [state, action] = useActionState<ImportState, FormData>(importStudents, undefined);
  const ref = useRef<HTMLTextAreaElement>(null);
  const valid = state?.preview?.filter((p) => p.ok).length ?? 0;
  return (
    <form action={action} className="flex flex-col gap-4">
      {state?.error && <Notice tone="coral">{state.error}</Notice>}
      {state?.imported !== undefined && <Notice>{state.imported} students imported.</Notice>}
      <label className="text-[10px] font-bold text-muted uppercase" htmlFor="csv">CSV rows</label>
      <Textarea id="csv" name="csv" ref={ref} rows={8} defaultValue={sample} className="font-mono text-[12px]" />
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label="Choose CSV file"
          className="text-[12px]"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f && ref.current) ref.current.value = await f.text();
          }}
        />
        <SubmitButton variant="secondary" pendingText="Checking…">Validate</SubmitButton>
        {valid > 0 && state?.imported === undefined && (
          <Button type="submit" name="confirm" value="1">Import {valid} valid row{valid === 1 ? "" : "s"}</Button>
        )}
      </div>
      {state?.preview && (
        <table className="w-full text-[12px]">
          <thead><tr className="border-b border-line text-left text-[10px] text-muted uppercase"><th className="py-2">Line</th><th>Student</th><th>Section</th><th>Result</th></tr></thead>
          <tbody>
            {state.preview.map((p) => (
              <tr key={p.line} className="border-b border-line">
                <td className="py-2">{p.line}</td><td className="font-bold">{p.name}</td><td>{p.section}</td>
                <td>{p.ok ? <Badge>Ready</Badge> : <Badge tone="coral">{p.problem}</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </form>
  );
}
