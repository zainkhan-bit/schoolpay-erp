import Link from "next/link";
import type { Slot, WeekCover } from "@/lib/queries/timetable";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TIMES = ["08:00", "08:40", "09:20", "10:20", "11:00", "11:40", "12:30"];
const tones = ["bg-mint", "bg-blue-soft", "bg-amber-soft", "bg-coral-soft", "bg-canvas"];

/** Week grid (days × periods). `label` picks what each cell shows for class, teacher or room views. */
export function TimetableGrid({
  slots, label = "section", editHref, highlightDay, cover = [], open = [],
}: {
  slots: Slot[];
  label?: "section" | "teacher" | "class";
  editHref?: (s: Slot) => string;
  highlightDay?: number;
  /** Lessons someone else takes in the week shown. */
  cover?: WeekCover[];
  /** Lessons of a teacher assignment that nobody takes in the week shown. */
  open?: { day: number; period: number; href: string }[];
}) {
  const at = new Map(slots.map((s) => [`${s.day}:${s.period}`, s]));
  const notes = new Map(cover.map((c) => [`${c.day}:${c.period}`, c]));
  const gaps = new Map(open.map((o) => [`${o.day}:${o.period}`, o]));
  return (
    <div className="mt-4 overflow-x-auto" tabIndex={0} role="region" aria-label="Weekly timetable, scroll sideways for more days">
      <table className="w-full min-w-[720px] border-separate border-spacing-1 text-[11px]">
        <thead>
          <tr>
            <th className="w-16 text-left text-[10px] font-bold text-muted uppercase">Period</th>
            {DAYS.map((d, i) => (
              <th key={d} scope="col" className={`rounded-8 py-2 text-[10px] font-bold uppercase ${highlightDay === i + 1 ? "bg-brand text-paper" : "text-muted"}`}>{d}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {TIMES.map((t, pi) => (
            <tr key={t}>
              <th scope="row" className="text-left align-top text-[10px] font-bold text-muted">P{pi + 1}<br /><span className="font-normal">{t}</span></th>
              {DAYS.map((_, di) => {
                const s = at.get(`${di + 1}:${pi + 1}`);
                const c = notes.get(`${di + 1}:${pi + 1}`), gap = gaps.get(`${di + 1}:${pi + 1}`);
                if (!s && !c?.mine) return <td key={di} className="rounded-8 bg-canvas/50" />;
                // a lesson this teacher takes for someone else
                if (!s || c?.mine) return (
                  <td key={di} className="h-16 rounded-8 bg-amber-soft p-2 align-top ring-1 ring-amber">
                    <span className="block font-bold text-ink">{c!.subject}</span>
                    <span className="block truncate text-muted">{c!.section}</span>
                    <span className="block font-bold text-[#8a5a12]">Cover{c!.regular ? ` for ${c!.regular}` : ""}</span>
                  </td>
                );
                const clash = s.teacher_clash || s.room_clash;
                const tone = clash ? "bg-coral-soft ring-1 ring-coral" : tones[(s.subject_id ?? 4) % tones.length];
                const sub = label === "teacher" ? s.section : label === "class" ? `${s.section} · ${s.teacher ?? ""}` : s.teacher ?? "Free period";
                const body = (
                  <>
                    <span className="block font-bold text-ink">{s.subject ?? "Free"}</span>
                    <span className="block truncate text-muted">{sub}</span>
                    {label !== "class" && <span className="block text-muted">{s.room}</span>}
                    {clash && <span className="block font-bold text-[#a23b22]">{s.teacher_clash ? "Teacher clash" : "Room clash"}</span>}
                    {c && !gap && <span className="block font-bold text-[#8a5a12]">Covered by {c.cover}</span>}
                  </>
                );
                return (
                  <td key={di} className={`h-16 rounded-8 p-2 align-top ${tone}`}>
                    {editHref ? <Link href={editHref(s)} className="block hover:underline">{body}</Link> : body}
                    {gap && <Link href={gap.href} className="mt-1 inline-block rounded-8 bg-paper px-1 font-bold text-[#a23b22] underline">Needs a teacher<span className="sr-only">, {DAYS[di]} period {pi + 1}</span></Link>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
