import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { DataTable } from "@/components/ui/table";
import { endTeacherAssignment } from "@/lib/actions/cover";
import { nice, type AssignmentRow, type DayRow } from "@/lib/assignments";
import { describeDays, KIND_LABEL, type Coverage } from "@/lib/assignments-core";
import { dateTime } from "@/lib/format";

/** Teacher assignments with their dates, who made them and, where `back` is given, a way to end each one. */
export function AssignmentList({ rows, today, back, empty, caption, coverage }: { rows: AssignmentRow[]; today: string; /** periods still without a teacher; also links each row to its own page */ coverage?: Map<number, Coverage>; back?: string; empty: string; caption: string }) {
  const over = (r: AssignmentRow) => r.cancelled || (r.ends_on !== null && r.ends_on < today);
  return (
    <DataTable rows={rows} rowKey={(r) => r.id} empty={empty} caption={caption} columns={[
      { key: "teacher", header: "Teacher", cell: (r) => <span>{coverage ? <Link href={`/cover/assignments/${r.id}`} className="block font-bold text-ink hover:text-brand hover:underline">{r.teacher}</Link> : <span className="block font-bold text-ink">{r.teacher}</span>}<span className="text-muted">{KIND_LABEL[r.kind]}{r.replaces ? ` for ${r.replaces}` : ""}</span></span> },
      { key: "scope", header: "Class or section", cell: (r) => <span>{r.scope}{r.lessons > 0 && <span className="block text-muted">{r.lessons} lessons</span>}</span> },
      { key: "dates", header: "Dates", cell: (r) => <span>{nice(r.starts_on)}{r.ends_on === r.starts_on ? "" : r.ends_on ? ` to ${nice(r.ends_on)}` : " onwards"}{r.weekdays && <span className="block text-muted">{describeDays(r.weekdays)}</span>}</span> },
      { key: "by", header: "Record", cell: (r) => <span className="text-muted">{r.created_by_name ? `${r.created_by_name}, ` : ""}{dateTime(r.created_at)}{r.note && <span className="block">{r.note}</span>}{(r.ended_by_name || r.end_reason) && <span className="block">Ended{r.ended_by_name ? ` by ${r.ended_by_name}` : ""}{r.end_reason ? `: ${r.end_reason}` : ""}</span>}</span> },
      { key: "status", header: "Status", cell: (r) => <span className="flex flex-wrap gap-1">{r.cancelled ? <Badge tone="gray">Cancelled</Badge> : over(r) ? <Badge tone="gray">Ended</Badge> : r.starts_on > today ? <Badge tone="blue">Upcoming</Badge> : <Badge>Active</Badge>}<CoverageBadge c={coverage?.get(r.id)} /></span> },
      ...(back ? [{ key: "action", header: "Action", cell: (r: AssignmentRow) => over(r) ? null : (
        <details>
          <summary className="cursor-pointer font-bold text-brand">{r.starts_on > today ? "Cancel" : "End"}<span className="sr-only"> {r.teacher}, {r.scope}</span></summary>
          <form action={endTeacherAssignment.bind(null, r.id, back)} className="mt-2 w-[180px] space-y-2">
            {r.starts_on <= today && <Input name="last_day" type="date" aria-label={`Last day for ${r.teacher}`} defaultValue={today} max={r.ends_on ?? undefined} required />}
            <Input name="reason" aria-label="Reason" placeholder="Reason (optional)" maxLength={200} />
            <SubmitButton size="sm" pendingText="Saving…">{r.starts_on > today ? "Cancel assignment" : "End assignment"}</SubmitButton>
          </form>
        </details>
      ) }] : []),
    ]} />
  );
}

const CoverageBadge = ({ c }: { c?: Coverage }) => !c ? null : !c.planned ? <Badge tone="gray">No lessons scheduled</Badge> : c.open ? <Badge tone="coral">{c.open} uncovered</Badge> : <Badge>Fully covered</Badge>;

/** Who is responsible on each day, with the regular teacher when someone stands in. */
export function ResponsibleDays({ rows, by }: { rows: DayRow[]; by: "section" | "date" }) {
  return (
    <ul className="mt-3 divide-y divide-line">
      {rows.length === 0 && <li className="py-3 text-[12px] text-muted">No school day to show.</li>}
      {rows.map((r) => (
        <li key={`${r.date}-${r.section_id}`} className="py-2 text-[12px]">
          <span className="flex items-start justify-between gap-3"><span className="shrink-0 font-bold text-ink">{by === "section" ? r.section : nice(r.date)}</span><span className="text-right text-ink">{r.responsible ?? "No teacher"}{r.temporary && r.standing && <span className="block text-[11px] text-muted">for {r.standing}</span>}</span></span>
          {r.covered && <span className="block text-[11px] text-muted">Cover: {r.covered}</span>}
        </li>
      ))}
    </ul>
  );
}
