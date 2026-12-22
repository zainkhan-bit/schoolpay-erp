"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { saveAssignment, type AssignState } from "@/lib/actions/cover";
import type { Kind } from "@/lib/assignments-core";
import type { Preview } from "@/lib/assignments";

type Props = {
  classes: { id: number; name: string }[];
  sections: { id: number; class_id: number; label: string }[];
  teachers: { id: number; name: string }[];
  today: string;
  /** Last day of the current academic year. */
  yearEnd: { name: string; ends_on: string } | null;
  preset: { kind: Kind; classId?: number; sectionId?: number };
};

const KINDS: { value: Kind; label: string; help: string }[] = [
  { value: "class_teacher", label: "Class teacher", help: "Standing role for a class" },
  { value: "section_teacher", label: "Section teacher", help: "Standing role for one section" },
  { value: "full_day", label: "Full-day coverage", help: "Takes every timetabled period" },
  { value: "substitute", label: "Temporary substitute", help: "Stands in, then the regular teacher resumes" },
];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const check = "flex items-start gap-2 text-[12px] text-ink";

export function AssignmentForm(props: Props) {
  // a new key empties the form for the next assignment
  const [round, setRound] = useState(0);
  return <Fields key={round} {...props} again={() => setRound(round + 1)} />;
}

function Fields({ classes, sections, teachers, today, yearEnd, preset, again }: Props & { again: () => void }) {
  const [state, action] = useActionState<AssignState, FormData>(saveAssignment, undefined);
  const [kind, setKind] = useState<Kind>(preset.kind);
  const [classId, setClassId] = useState(String(preset.classId ?? ""));
  const [ends, setEnds] = useState("");
  const [repeat, setRepeat] = useState(false);
  const covering = kind === "full_day" || kind === "substitute";
  const p = state?.preview;
  if (state?.ok) return <div className="space-y-3"><Notice>{state.ok}</Notice>{state.coverage && <Notice tone={state.open ? "amber" : "mint"}>{state.coverage} <Link href={`/cover/assignments/${state.id}`} className="font-bold underline">{state.open ? "See and resolve the periods" : "See the periods"}</Link></Notice>}<Button type="button" variant="secondary" size="sm" onClick={again}>Make another assignment</Button></div>;
  return (
    <ActionForm action={action} className="space-y-4">
      {state?.error && <Notice tone="coral">{state.error}</Notice>}
      <fieldset>
        <legend className="mb-2 text-[10px] font-bold text-muted uppercase">Assignment</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {KINDS.map((k) => (
            <label key={k.value} className={`flex cursor-pointer items-start gap-2 rounded-12 border px-3 py-2 text-[12px] ${kind === k.value ? "border-brand bg-mint" : "border-line bg-paper"}`}>
              <input type="radio" name="kind" value={k.value} checked={kind === k.value} onChange={() => setKind(k.value)} className="mt-[2px]" />
              <span><span className="block font-bold text-ink">{k.label}</span><span className="text-[11px] text-ink">{k.help}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Class" name="class_id">
          <Select id="class_id" name="class_id" value={classId} onChange={(e) => setClassId(e.target.value)} required={kind !== "substitute"}>
            <option value="">{kind === "substitute" ? "All classes of the absent teacher" : "Choose…"}</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </FormField>
        {kind !== "class_teacher" && (
          <FormField label="Section" name="section_id">
            <Select id="section_id" name="section_id" key={classId} defaultValue={preset.sectionId ?? ""} required={kind === "section_teacher"}>
              <option value="">{kind === "section_teacher" ? "Choose…" : "All sections"}</option>
              {sections.filter((s) => String(s.class_id) === classId).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </Select>
          </FormField>
        )}
        <FormField label="Teacher" name="employee_id">
          <Select id="employee_id" name="employee_id" defaultValue="" required><option value="">Choose…</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
        </FormField>
        {kind === "substitute" && (
          <FormField label="Stands in for" name="replaces_id" hint="Only this teacher’s lessons are taken.">
            <Select id="replaces_id" name="replaces_id" defaultValue="" required={!classId}><option value="">{classId ? "Everyone in the class or section" : "Choose…"}</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
          </FormField>
        )}
        <FormField label="First day" name="starts_on"><Input id="starts_on" name="starts_on" type="date" defaultValue={today} min={covering ? today : undefined} required /></FormField>
        <FormField label="Last day" name="ends_on" hint={covering ? "The same as the first day for one day." : "Leave empty to keep the role until you end it."}>
          <Input id="ends_on" name="ends_on" type="date" value={ends} onChange={(e) => setEnds(e.target.value)} required={covering} />
        </FormField>
      </div>
      {yearEnd && <button type="button" onClick={() => setEnds(yearEnd.ends_on)} className="text-[11px] font-bold text-brand hover:underline">Until the end of {yearEnd.name}</button>}
      {kind === "class_teacher" && <label className={check}><input type="checkbox" name="all_sections" defaultChecked className="mt-[2px]" /> Responsible for all sections of the class</label>}
      {!covering && <label className={check}><input type="checkbox" name="teaches" className="mt-[2px]" /> Also teaches every timetabled period. This reserves the periods, so choose a last day.</label>}
      {covering && (
        <fieldset className="space-y-2">
          <legend className="sr-only">Repeat</legend>
          <label className={check}><input type="checkbox" name="repeat" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} className="mt-[2px]" /> Only on some weekdays, every week</label>
          {repeat && <div className="flex flex-wrap gap-3">{DAYS.map((d, i) => <label key={d} className="flex items-center gap-1 text-[12px] font-bold text-ink"><input type="checkbox" name="weekdays" value={i + 1} /> {d}</label>)}</div>}
        </fieldset>
      )}
      <FormField label="Note (optional)" name="note"><Input id="note" name="note" maxLength={200} /></FormField>
      {p && <PreviewPanel p={p} covering={covering} />}
      <input type="hidden" name="seen" value={p?.key ?? ""} />
      <SubmitButton pendingText={p ? "Saving…" : "Checking…"}>{p ? "Save assignment" : "Check for clashes"}</SubmitButton>
    </ActionForm>
  );
}

function PreviewPanel({ p, covering }: { p: Preview; covering: boolean }) {
  return (
    <section aria-label="Check before saving" className="space-y-3 rounded-12 border border-line p-4 text-[12px]">
      {p.days > 0 && (
        <div>
          <p className="font-bold text-ink">{p.days} school {p.days === 1 ? "day" : "days"}, {p.lessons} {p.lessons === 1 ? "lesson" : "lessons"} to reserve</p>
          {p.hasTimetable ? (
            <ul className="mt-1 text-muted">
              {p.schedule.map((d) => <li key={d.date}>{day(d.date)}: {d.periods.length ? `periods ${d.periods.join(", ")}` : "no periods"}{d.clashes ? `, ${d.clashes} ${d.clashes === 1 ? "clash" : "clashes"}` : ""}</li>)}
              {p.days > p.schedule.length && <li>and {p.days - p.schedule.length} more days</li>}
            </ul>
          ) : <p className="mt-1 text-[#8a5a12]">There are no lessons to take on the timetable for these days. Only the responsibility is recorded.</p>}
        </div>
      )}
      {p.days === 0 && !covering && <p className="text-ink">A standing role. No timetable periods are reserved.</p>}
      {p.clashCount > 0 ? (
        <div className="rounded-12 bg-coral-soft p-3 text-[#7a2e1d]">
          <p className="font-bold">{p.clashCount} timetable {p.clashCount === 1 ? "clash" : "clashes"}</p>
          <ul className="mt-1 max-h-56 overflow-y-auto" tabIndex={0} aria-label="Timetable clashes">
            {p.clashes.map((c, i) => <li key={i}>{day(c.date)}, period {c.period}, {c.section}: {c.existing}</li>)}
            {p.clashCount > p.clashes.length && <li>and {p.clashCount - p.clashes.length} more</li>}
          </ul>
          <label className="mt-2 flex items-start gap-2 font-bold"><input type="checkbox" name="skip_clashes" className="mt-[2px]" /> Leave these periods as they are and take the rest</label>
        </div>
      ) : p.days > 0 && p.hasTimetable && <p className="font-bold text-brand">No timetable clashes.</p>}
      {p.roles.length > 0 && (
        <div className="rounded-12 bg-amber-soft p-3 text-[#7a4d0c]">
          <ul>{p.roles.map((r) => <li key={r.id}>{r.text}</li>)}</ul>
          <label className="mt-2 flex items-start gap-2 font-bold"><input type="checkbox" name="replace_role" className="mt-[2px]" /> Replace for these dates. The history is kept.</label>
        </div>
      )}
    </section>
  );
}
