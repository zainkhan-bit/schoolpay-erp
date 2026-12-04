import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form";

/** GET form to choose a section and date for the register. */
export function RegisterPicker({ action, sections, sectionId, onDate, max }: { action: string; sections: { id: number; label: string }[]; sectionId: number; onDate: string; max: string }) {
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor="section">Section</label>
      <Select id="section" name="section" defaultValue={sectionId} className="w-[130px]">
        {sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
      </Select>
      <label className="sr-only" htmlFor="date">Date</label>
      <Input id="date" name="date" type="date" defaultValue={onDate} max={max} className="w-[160px]" />
      <Button type="submit" variant="secondary">Open</Button>
    </form>
  );
}
