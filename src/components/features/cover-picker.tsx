import { Button } from "@/components/ui/button";
import { assignCoverTeacher } from "@/lib/actions/cover";
import type { PlanPeriod } from "@/lib/queries/cover";

/** Choose who takes one lesson, from the teachers free in that period. `back` returns to the page it is shown on. */
export function CoverPicker({ day, p, back }: { day: string; p: PlanPeriod; back?: string }) {
  return (
    <form action={assignCoverTeacher.bind(null, day, p.slotId)} className="flex flex-col items-end gap-1">
      {back && <input type="hidden" name="back" value={back} />}
      <div className="flex items-center gap-1">
        <select aria-label={`Substitute for period ${p.period}, ${p.section}`} name="teacher_id" className="h-8 max-w-[170px] rounded-8 border border-line bg-paper px-1 text-[11px]">
          {p.suggestions.map((t) => <option key={t.id} value={t.id}>{t.regular ? `${t.name} (regular teacher)` : `${t.name}${t.sameSubject ? " ★" : ""} · ${t.coversThisWeek} this wk`}</option>)}
        </select>
        <Button size="sm">Assign</Button>
      </div>
      <input name="note" aria-label="Note for the substitute" placeholder="Note (optional), e.g. worksheet on desk" className="h-7 w-[220px] rounded-8 border border-line bg-paper px-2 text-[11px]" />
    </form>
  );
}
