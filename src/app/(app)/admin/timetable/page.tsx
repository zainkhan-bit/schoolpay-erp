import type { Metadata } from "next";
import Link from "next/link";
import { TimetableGrid } from "@/components/features/timetable-grid";
import { WeekNav } from "@/components/features/week-nav";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { RecordList, RecordRow, WIDE_ACTION } from "@/components/ui/list";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { Tabs } from "@/components/ui/tabs";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { assignedPeriods } from "@/lib/assignments";
import { isoDow, weekBounds, weekParam } from "@/lib/cover-core";
import { addDays } from "@/lib/date-range";
import { dateTime, num, todayISO } from "@/lib/format";
import { getTimetableConflicts, listTeachers } from "@/lib/queries/academics";
import { listSectionsWithClass } from "@/lib/queries/students";
import {
  DAY_NAMES, freeTeachers, getRoomWeek, getSectionWeek, getTeacherWeek, getTimetableStats, getTodayCover, getWeekCover, listRooms, type Slot,
} from "@/lib/queries/timetable";
import { coverSlot, publishTimetable, updateSlot } from "./actions";

export const metadata: Metadata = { title: "Timetable builder · School Pay" };
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const link = "text-[11px] font-bold text-brand hover:underline";

export default async function TimetablePage({ searchParams }: PageProps<"/admin/timetable">) {
  const user = await requireSchoolUser(["school_admin"]);
  const sp = await searchParams;
  const view = str(sp.view) ?? "class";
  const today = ((new Date().getDay() + 6) % 7) + 1;
  const day = Math.min(6, Math.max(1, Number(str(sp.day)) || (today > 6 ? 1 : today)));
  const [k, sections, teachers, rooms, conflicts] = await Promise.all([
    getTimetableStats(user.schoolId), listSectionsWithClass(user.schoolId), listTeachers(user.schoolId), listRooms(user.schoolId), getTimetableConflicts(user.schoolId),
  ]);
  const sectionId = Number(str(sp.section)) || sections.find((s) => s.label.endsWith("6A"))?.id || sections[0]?.id;
  const teacherId = Number(str(sp.teacher)) || teachers[0]?.id;
  const room = str(sp.room) ?? rooms[0];

  let slots: Slot[] = [];
  let heading = "";
  if (view === "teacher") { slots = await getTeacherWeek(user.schoolId, teacherId); heading = teachers.find((t) => t.id === teacherId)?.name ?? ""; }
  else if (view === "room") { slots = await getRoomWeek(user.schoolId, room); heading = `Room ${room}`; }
  else if (view !== "cover") { slots = await getSectionWeek(user.schoolId, sectionId); heading = sections.find((s) => s.id === sectionId)?.label ?? ""; }
  const current = weekBounds(todayISO())[0], monday = weekParam(sp.week, current);
  const cover = view === "teacher" && teacherId ? await getWeekCover(user.schoolId, monday, { teacherId }) : (view === "class" || view === "student") && sectionId ? await getWeekCover(user.schoolId, monday, { sectionId }) : [];
  // lessons of teacher assignments that still have nobody, from today on
  const from = monday < todayISO() ? todayISO() : monday, gaps = view === "class" || view === "teacher" ? await assignedPeriods(user.schoolId, from, addDays(monday, 5)) : [];
  const open = gaps.filter((p) => p.status === "open" && (view === "teacher" ? p.regular_id === teacherId : p.section_id === sectionId)).map((p) => ({ day: isoDow(p.date), period: p.period, href: `/cover/assignments/${p.assignment.id}?week=${monday}` }));
  const daySlots = slots.filter((s) => s.day === day);
  const editId = Number(str(sp.edit));
  const editing = slots.find((s) => s.id === editId);
  const readOnly = view === "student";
  const qs = (extra: Record<string, string | number>) => {
    const p = new URLSearchParams({ view, day: String(day), ...(monday !== current ? { week: monday } : {}), ...(view === "teacher" ? { teacher: String(teacherId) } : view === "room" ? { room } : { section: String(sectionId) }) });
    for (const [a, b] of Object.entries(extra)) p.set(a, String(b));
    return `/admin/timetable?${p}`;
  };
  const back = qs({}).replace(/&?edit=\d+/, "");

  return (
    <>
      <PageHeader
        title="Timetable builder"
        subtitle={k.published_at ? `Last published ${dateTime(k.published_at)}` : "Draft schedule · not yet published"}
        actions={<><ButtonLink href="/admin/timetable/wizard" size="sm">Setup wizard</ButtonLink><ButtonLink href="/admin/timetable/allocation" variant="secondary" size="sm">Allocation</ButtonLink><ButtonLink href="/admin/timetable/conflicts" variant="secondary" size="sm">Conflicts</ButtonLink><ButtonLink href="/admin/academics" variant="ghost" size="sm">Academic structure</ButtonLink></>}
      />
      {sp.saved && <div className="mb-4"><Notice>Period saved.</Notice></div>}
      {sp.published && <div className="mb-4"><Notice>Timetable published. Teachers and students have been notified.</Notice></div>}
      {sp.covered && <div className="mb-4"><Notice>Cover arranged and the teacher notified.</Notice></div>}

      <StatGrid>
        <StatCard label="Weekly periods" value={num(k.periods)} note={`Across ${k.sections} sections`} />
        <StatCard label="Teachers assigned" value={num(k.teachers)} note={k.unallocated ? `${k.unallocated} need allocation` : "All subjects allocated"} tone="blue" />
        <StatCard label="Room conflicts" value={k.room_conflicts} note={k.room_conflicts ? "Double-booked rooms" : "No overlaps"} tone={k.room_conflicts ? "coral" : "brand"} />
        <StatCard label="Teacher conflicts" value={k.teacher_conflicts} note={k.teacher_conflicts ? "Require changes" : "No clashes"} tone={k.teacher_conflicts ? "coral" : "amber"} />
      </StatGrid>

      <div className="mt-6">
        <Tabs
          current={view}
          items={[
            { label: "Class timetable", value: "class", href: `/admin/timetable?view=class&section=${sectionId}` },
            { label: "Teacher timetable", value: "teacher", href: `/admin/timetable?view=teacher&teacher=${teacherId}` },
            { label: "Room timetable", value: "room", href: `/admin/timetable?view=room&room=${encodeURIComponent(room ?? "")}` },
            { label: "Student read-only view", value: "student", href: `/admin/timetable?view=student&section=${sectionId}` },
            { label: "Cover today", value: "cover", href: "/cover" },
          ]}
        />
      </div>

      {view === "cover" ? (
        <CoverView schoolId={user.schoolId} today={today} />
      ) : (
        <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-6">
            <Card className="p-5">
              <form className="flex flex-wrap items-end gap-3" action="/admin/timetable">
                <input type="hidden" name="view" value={view} />
                {view === "teacher" ? (
                  <FormField label="Teacher" name="teacher" className="min-w-56"><Select id="teacher" name="teacher" defaultValue={teacherId}>{teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></FormField>
                ) : view === "room" ? (
                  <FormField label="Room" name="room" className="min-w-40"><Select id="room" name="room" defaultValue={room}>{rooms.map((r) => <option key={r}>{r}</option>)}</Select></FormField>
                ) : (
                  <FormField label="Section" name="section" className="min-w-40"><Select id="section" name="section" defaultValue={sectionId}>{sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select></FormField>
                )}
                <FormField label="Day" name="day"><Select id="day" name="day" defaultValue={day}>{DAY_NAMES.slice(1).map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</Select></FormField>
                <SubmitButton variant="secondary">Show</SubmitButton>
              </form>
            </Card>

            {editing && !readOnly && (
              <EditSlot slot={editing} back={back} clash={str(sp.clash)} schoolId={user.schoolId} teachers={teachers} />
            )}

            <Card className="p-5">
              <CardHeader title={`${DAY_NAMES[day]} · ${heading}`} subtitle={readOnly ? "What students and parents see" : "Editable schedule with conflict validation"} />
              <RecordList empty="No periods on this day.">
                {daySlots.flatMap((s) => {
                  const clash = s.teacher_clash || s.room_clash;
                  const row = (
                    <RecordRow
                      key={s.id}
                      item={`${s.starts_at} · Period ${s.period}`}
                      detail={`${s.subject ?? "Free period"} · ${view === "teacher" ? s.section : s.teacher ?? "No teacher"} · ${s.room}`}
                      status={clash ? <Badge tone="coral">Conflict</Badge> : s.teacher ? <Badge>Active</Badge> : <Badge tone="amber">No teacher</Badge>}
                      action={readOnly ? "" : <Link className={link} href={qs({ edit: s.id })}>{clash ? "Resolve →" : "Edit →"}</Link>}
                    />
                  );
                  return s.period === 3 ? [row, <RecordRow key="break" item="10:00 · Break" detail="Student break" status={<Badge tone="gray">Break</Badge>} action="" />] : [row];
                })}
              </RecordList>
            </Card>

            <Card className="p-5">
              <CardHeader title="Week at a glance" subtitle={readOnly ? "Read-only" : "Select a period to edit it"} action={view === "room" ? undefined : <WeekNav monday={monday} current={current} href={(m) => qs({ week: m })} />} />
              <TimetableGrid slots={slots} label={view === "teacher" ? "teacher" : view === "room" ? "class" : "section"} highlightDay={day} cover={cover} open={open} editHref={readOnly ? undefined : (s) => qs({ edit: s.id, day: s.day })} />
            </Card>
          </div>

          <div className="space-y-6">
            <Card className="p-5">
              <CardHeader title="Conflict checker" subtitle="Teacher and room validation" action={<Badge tone={conflicts.length ? "coral" : "mint"}>{conflicts.length ? `${conflicts.length} issues` : "Clear"}</Badge>} />
              <ul className="mt-3">
                {conflicts.length === 0 && <li className="py-3 text-[12px] text-muted">No teacher or room is booked twice.</li>}
                {conflicts.slice(0, 8).map((c, i) => (
                  <li key={i} className="flex items-center justify-between gap-2 border-b border-line py-3 text-[12px] last:border-0">
                    <span><b className="text-ink">{c.kind === "teacher" ? `${c.who} assigned twice` : `Room ${c.who} overlap`}</b><br /><span className="text-muted">{DAY_NAMES[c.day]} P{c.period} · {c.sections}</span></span>
                    <Link className={link} href={`/admin/timetable?view=${c.kind === "teacher" ? "teacher" : "room"}&day=${c.day}&${c.kind === "teacher" ? `teacher=${teachers.find((t) => t.name === c.who)?.id ?? ""}` : `room=${encodeURIComponent(c.who)}`}`}>Open →</Link>
                  </li>
                ))}
              </ul>
            </Card>
            <Card className="p-5">
              <CardHeader title="Publish" subtitle="Teachers and students are notified when you publish" />
              <form action={publishTimetable} className="mt-4">
                <SubmitButton className="w-full" pendingText="Publishing…">Publish weekly schedule</SubmitButton>
              </form>
              {k.teacher_conflicts + k.room_conflicts > 0 && <p className="mt-3 text-[11px] text-[#a23b22]">Resolve conflicts before publishing where possible.</p>}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

async function EditSlot({ slot, back, clash, schoolId, teachers }: { slot: Slot; back: string; clash?: string; schoolId: number; teachers: { id: number; name: string; department: string }[] }) {
  const subjects = await sql<{ id: number; name: string }[]>`select id, name from subjects where school_id = ${schoolId} order by name`;
  const action = updateSlot.bind(null, slot.id, back);
  return (
    <Card className="border-brand p-5">
      <CardHeader title={`Edit ${DAY_NAMES[slot.day]} period ${slot.period} · ${slot.section}`} subtitle={`${slot.starts_at}–${slot.ends_at}`} action={<Link className={link} href={back}>Cancel</Link>} />
      {clash && <div className="mt-3"><Notice tone="coral">{clash} Choose another option or tick “Allow clash”.</Notice></div>}
      <form action={action} className="mt-4 grid gap-3 sm:grid-cols-3">
        <FormField label="Subject" name="subject_id"><Select id="subject_id" name="subject_id" defaultValue={slot.subject_id ?? ""}><option value="">Free period</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></FormField>
        <FormField label="Teacher" name="teacher_id"><Select id="teacher_id" name="teacher_id" defaultValue={slot.teacher_id ?? ""}><option value="">No teacher</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.department}</option>)}</Select></FormField>
        <FormField label="Room" name="room"><Input id="room" name="room" defaultValue={slot.room} /></FormField>
        <label className="flex items-center gap-2 text-[12px] text-muted sm:col-span-2"><input type="checkbox" name="force" /> Allow clash (save even if the teacher or room is booked)</label>
        <SubmitButton pendingText="Saving…">Save period</SubmitButton>
      </form>
    </Card>
  );
}

async function CoverView({ schoolId, today }: { schoolId: number; today: number }) {
  const rows = today > 6 ? [] : await getTodayCover(schoolId);
  const options = new Map<number, Awaited<ReturnType<typeof freeTeachers>>>();
  for (const p of new Set(rows.filter((r) => !r.cover).map((r) => r.period))) options.set(p, await freeTeachers(schoolId, today, p));
  return (
    <Card className="mt-6 p-5">
      <CardHeader title="Teaching cover today" subtitle={`${rows.filter((r) => !r.cover).length} periods need cover · ${rows.filter((r) => r.cover).length} arranged`} />
      <RecordList cols={WIDE_ACTION} head={["Period", "Class", "Status", "Cover"]} empty="Every teacher is in today. No cover needed.">
        {rows.map((r) => (
          <RecordRow
            cols={WIDE_ACTION}
            key={r.slot_id}
            item={`${r.starts_at} · P${r.period}`}
            detail={`${r.section} · ${r.subject} · ${r.teacher} away`}
            status={r.cover ? <Badge>Covered</Badge> : <Badge tone="coral">Uncovered</Badge>}
            action={r.cover ? <span className="text-[11px] font-bold text-ink">{r.cover}</span> : (
              <form action={coverSlot.bind(null, r.slot_id)} className="flex items-center justify-end gap-1">
                <select aria-label="Cover teacher" name="cover_teacher_id" className="h-8 max-w-[160px] rounded-8 border border-line bg-paper px-1 text-[11px]">
                  {(options.get(r.period) ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <button className="h-8 rounded-8 bg-brand px-2 text-[11px] font-bold text-paper">Assign</button>
              </form>
            )}
          />
        ))}
      </RecordList>
    </Card>
  );
}
