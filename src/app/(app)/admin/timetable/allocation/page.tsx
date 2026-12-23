import type { Metadata } from "next";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { saveAllocation } from "@/lib/actions/planning";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { BOUNDS, getTimetableConfig, WEIGHT } from "@/lib/queries/planning";
import { listSectionsWithClass } from "@/lib/queries/students";

export const metadata: Metadata = { title: "Difficulty-based allocation · School Pay" };
const TONE = { heavy: "coral", medium: "amber", light: "blue" } as const;

export default async function AllocationPage({ searchParams }: PageProps<"/admin/timetable/allocation">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const [cfg, sections] = await Promise.all([getTimetableConfig(user.schoolId), listSectionsWithClass(user.schoolId)]);
  const sectionId = (sections.find((s) => s.id === Number(sp.section)) ?? sections[0])?.id;
  const rows = sectionId ? await sql<{ subject_id: number; name: string; difficulty: keyof typeof BOUNDS; periods: number; teacher: string | null }[]>`
    select ss.subject_id, su.name, su.difficulty, ss.periods_per_week as periods, e.name as teacher
    from section_subjects ss join subjects su on su.id = ss.subject_id left join employees e on e.id = ss.teacher_id
    where ss.section_id = ${sectionId} order by array_position(array['heavy','medium','light'], su.difficulty), su.name` : [];
  const capacity = cfg.days * cfg.periods;
  const used = rows.reduce((a, r) => a + r.periods, 0);
  const outside = rows.filter((r) => r.periods < BOUNDS[r.difficulty][0] || r.periods > BOUNDS[r.difficulty][1]).length;
  const bad = rows.find((r) => r.subject_id === Number(sp.subject));

  return (
    <>
      <PageHeader title="Difficulty-based period allocation" subtitle="Heavy subjects get more weekly periods, light subjects fewer, within the school's limits."
        actions={<><ButtonLink href="/admin/timetable/wizard?step=4" variant="secondary" size="sm">Generate timetable</ButtonLink><ButtonLink href="/admin/timetable" variant="ghost" size="sm">Timetable</ButtonLink></>} />
      {sp.saved && <div className="mb-4"><Notice>Allocation saved. Regenerate the section&apos;s timetable to apply it.</Notice></div>}
      {sp.error === "bounds" && <div className="mb-4"><Notice tone="coral">{bad ? `${bad.name} must have ${BOUNDS[bad.difficulty][0]}–${BOUNDS[bad.difficulty][1]} periods a week.` : "A value is outside its allowed range."}</Notice></div>}
      {sp.error === "total" && <div className="mb-4"><Notice tone="coral">{sp.n} periods is more than the {capacity} slots in the week.</Notice></div>}
      <StatGrid>
        <StatCard label="Weekly slots" value={capacity} note={`${cfg.days} days × ${cfg.periods} periods`} />
        <StatCard label="Allocated" value={used} note={`${capacity - used} free`} tone="blue" />
        <StatCard label="Subjects" value={rows.length} note="In this section" tone="amber" />
        <StatCard label="Outside limits" value={outside} note={outside ? "Adjust or auto-allocate" : "All within limits"} tone={outside ? "coral" : "brand"} />
      </StatGrid>
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="p-6">
          <form action="/admin/timetable/allocation" className="flex flex-wrap items-end gap-3">
            <FormField label="Section" name="section"><Select id="section" name="section" defaultValue={String(sectionId)}>{sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select></FormField>
            <button className="h-[44px] rounded-12 border border-line px-4 text-[12px] font-bold text-ink hover:bg-canvas">Show</button>
          </form>
          <form action={saveAllocation.bind(null, sectionId)} className="mt-6">
            <table className="w-full text-[12px]">
              <thead><tr className="border-b border-line text-left text-[11px] text-muted"><th className="py-2">Subject</th><th>Difficulty</th><th>Teacher</th><th>Allowed</th><th className="w-28">Periods / week</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.subject_id} className="border-b border-line">
                    <td className="py-2 font-bold">{r.name}</td>
                    <td><Badge tone={TONE[r.difficulty]}>{r.difficulty}</Badge></td>
                    <td>{r.teacher ?? <span className="text-coral-ink">Unassigned</span>}</td>
                    <td className="text-muted">{BOUNDS[r.difficulty][0]}–{BOUNDS[r.difficulty][1]}</td>
                    <td className="py-1"><Input aria-label={`${r.name} periods`} name={`p_${r.subject_id}`} type="number" min={BOUNDS[r.difficulty][0]} max={BOUNDS[r.difficulty][1]} defaultValue={r.periods} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > 0 && <div className="mt-4 flex flex-wrap gap-2">
              <SubmitButton name="mode" value="manual">Save manual allocation</SubmitButton>
              <SubmitButton name="mode" value="auto" variant="secondary" formNoValidate>Auto-allocate by difficulty</SubmitButton>
            </div>}
          </form>
        </Card>
        <Card className="h-fit p-6">
          <CardHeader title="How auto-allocation works" />
          <ul className="mt-4 space-y-3 text-[12px] text-muted">
            {(Object.keys(BOUNDS) as (keyof typeof BOUNDS)[]).map((d) => <li key={d} className="flex justify-between"><Badge tone={TONE[d]}>{d}</Badge><span>{BOUNDS[d][0]}–{BOUNDS[d][1]} periods · weight {WEIGHT[d]}</span></li>)}
          </ul>
          <p className="mt-4 text-[12px] text-muted">Every subject starts at its minimum. Remaining slots are shared out by weight until each subject reaches its maximum or the week is full.</p>
        </Card>
      </div>
    </>
  );
}
