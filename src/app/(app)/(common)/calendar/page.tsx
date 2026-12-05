import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { addStandardDates, deleteEvent, saveEvent } from "@/lib/actions/calendar";
import { requireSchoolUser } from "@/lib/auth";
import { AUDIENCES, EDITABLE_KINDS, KINDS, audiencesFor, monthGrid, monthKey, parseMonth, type Kind } from "@/lib/calendar-core";
import { todayISO } from "@/lib/format";
import { eventsBetween, getEvent, upcomingEvents, type CalEvent } from "@/lib/queries/calendar";
import { ConfirmButton } from "@/components/ui/confirm-button";

export const metadata: Metadata = { title: "Academic calendar · School Pay" };

type SP = Promise<Record<string, string | string[] | undefined>>;
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const kindOf = (k: string) => KINDS[k as Kind] ?? KINDS.event;
const dot: Record<string, string> = { brand: "bg-brand", coral: "bg-coral", amber: "bg-amber", blue: "bg-blue", gray: "bg-muted", mint: "bg-[#3f9a7a]" };
const fmt = (d: string, opts: Intl.DateTimeFormatOptions) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
function when(e: CalEvent) {
  const range = e.from_date === e.to_date ? fmt(e.from_date, { weekday: "short", day: "numeric", month: "short" }) : `${fmt(e.from_date, { day: "numeric", month: "short" })} – ${fmt(e.to_date, { day: "numeric", month: "short" })}`;
  return e.all_day ? range : `${range} · ${e.start_time}${e.end_time !== e.start_time ? `–${e.end_time}` : ""}`;
}

export default async function CalendarPage({ searchParams }: { searchParams: SP }) {
  const user = await requireSchoolUser();
  const sp = await searchParams;
  const isAdmin = user.role === "school_admin";
  const today = todayISO();
  const { year, month } = parseMonth(typeof sp.m === "string" ? sp.m : undefined, today);
  const grid = monthGrid(year, month);
  const first = grid[0][0].day;
  const last = grid.at(-1)!.at(-1)!.day;
  const auds = audiencesFor(user.role);
  const editId = isAdmin && typeof sp.edit === "string" ? Number(sp.edit) : 0;
  const [events, upcoming, editing] = await Promise.all([
    eventsBetween(user.schoolId, first, last, auds),
    upcomingEvents(user.schoolId, today, auds),
    editId ? getEvent(user.schoolId, editId) : null,
  ]);
  const mk = monthKey(year, month);
  const inMonth = events.filter((e) => e.to_date >= `${mk}-01` && e.from_date <= `${mk}-31`);
  const on = (day: string) => events.filter((e) => e.from_date <= day && e.to_date >= day);
  const holidays = inMonth.filter((e) => e.kind === "holiday").length;
  const showForm = isAdmin && (editing || sp.new);
  const title = fmt(`${mk}-01`, { month: "long", year: "numeric" });

  return (
    <>
      <PageHeader
        title="Academic calendar"
        subtitle={isAdmin ? "Term dates, holidays, exams and meetings for the whole school. Choose who sees each date and notify them." : "Term dates, holidays, exams and school events."}
        actions={isAdmin ? (
          <div className="flex flex-wrap gap-2">
            <form action={addStandardDates}><SubmitButton variant="secondary" pendingText="Adding…">Add standard dates</SubmitButton></form>
            <ButtonLink href={`/calendar?m=${mk}&new=1#event-form`}>Add date</ButtonLink>
          </div>
        ) : undefined}
      />
      {sp.saved && <div className="mb-4"><Notice>Saved{sp.sent && sp.sent !== "0" ? ` and ${sp.sent} people notified` : ""}.</Notice></div>}
      {sp.deleted && <div className="mb-4"><Notice>Date removed from the calendar.</Notice></div>}
      {typeof sp.standard === "string" && <div className="mb-4"><Notice tone={sp.standard === "0" ? "blue" : "mint"}>{sp.standard === "0" ? "Standard dates are already on the calendar." : `${sp.standard} standard dates added: term start and end, and national holidays. Add Eid and other Islamic holidays once their dates are announced.`}</Notice></div>}
      {sp.error && <div className="mb-4"><Notice tone="coral">{sp.error === "missing" ? "That date no longer exists." : "Check the title and dates and try again."}</Notice></div>}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Card className="p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[18px] font-bold text-ink">{title}</h2>
              <nav aria-label="Change month" className="flex items-center gap-2">
                <ButtonLink size="sm" variant="secondary" href={`/calendar?m=${monthKey(year, month, -1)}`} aria-label="Previous month">‹ Prev</ButtonLink>
                <ButtonLink size="sm" variant="secondary" href="/calendar">This month</ButtonLink>
                <ButtonLink size="sm" variant="secondary" href={`/calendar?m=${monthKey(year, month, 1)}`} aria-label="Next month">Next ›</ButtonLink>
              </nav>
            </div>
            <div className="hidden md:block" aria-hidden="true">
              <div className="grid grid-cols-7 gap-px overflow-hidden rounded-12 border border-line bg-line">
                {WEEK.map((w) => <div key={w} className="bg-canvas px-2 py-1 text-[10px] font-bold uppercase text-muted">{w}</div>)}
                {grid.flat().map(({ day, inMonth: im }) => {
                  const list = on(day);
                  const off = list.some((e) => e.kind === "holiday");
                  return (
                    <div key={day} className={`min-h-[84px] p-1.5 ${im ? (off ? "bg-coral-soft" : "bg-paper") : "bg-canvas/60"}`}>
                      <span className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${day === today ? "bg-brand text-paper" : im ? "text-ink" : "text-muted"}`}>{Number(day.slice(8))}</span>
                      <ul className="mt-1 space-y-0.5">
                        {list.slice(0, 3).map((e) => (
                          <li key={e.id} className="flex items-center gap-1 truncate text-[10px] text-ink">
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot[kindOf(e.kind).tone]}`} />{e.title}
                          </li>
                        ))}
                        {list.length > 3 && <li className="text-[10px] text-muted">+{list.length - 3} more</li>}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="mt-4">
              <h3 className="mb-2 text-[13px] font-bold text-ink">{inMonth.length} date{inMonth.length === 1 ? "" : "s"} in {title}{holidays ? ` · ${holidays} holiday${holidays > 1 ? "s" : ""}` : ""}</h3>
              {inMonth.length ? (
                <ul className="divide-y divide-line">
                  {inMonth.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-[12px]">
                      <div className="min-w-0">
                        <p className="font-bold text-ink">{e.title}</p>
                        <p className="text-muted">{when(e)}{isAdmin ? ` · ${AUDIENCES[e.audience as keyof typeof AUDIENCES] ?? e.audience}` : ""}</p>
                        {e.description && <p className="mt-1 text-ink">{e.description}</p>}
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge tone={kindOf(e.kind).tone}>{kindOf(e.kind).label}</Badge>
                        {isAdmin && <>
                          <Link className="text-[11px] font-bold text-brand hover:underline" href={`/calendar?m=${mk}&edit=${e.id}#event-form`} aria-label={`Edit ${e.title}`}>Edit</Link>
                          <form action={deleteEvent.bind(null, e.id)}><ConfirmButton title={`Delete “${e.title}”?`} body="It will disappear from everyone’s calendar." aria-label={`Delete ${e.title}`}>Delete</ConfirmButton></form>
                        </>}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-[12px] text-muted">Nothing on the calendar this month.{isAdmin ? " Use “Add date” or “Add standard dates”." : ""}</p>}
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          {showForm && (
            <Card className="p-5" id="event-form">
              <CardHeader title={editing ? "Edit date" : "Add a date"} subtitle="Leave the time empty for an all-day date" />
              <form action={saveEvent} className="mt-4 space-y-3">
                <input type="hidden" name="id" value={editing?.id ?? 0} />
                <FormField label="Title" name="title"><Input id="title" name="title" required minLength={3} maxLength={120} defaultValue={editing?.title} placeholder="e.g. Mid-term exams" /></FormField>
                <FormField label="Type" name="kind">
                  <Select id="kind" name="kind" defaultValue={editing?.kind ?? "event"}>
                    {EDITABLE_KINDS.map((k) => <option key={k} value={k}>{KINDS[k].label}</option>)}
                  </Select>
                </FormField>
                <div className="grid grid-cols-2 gap-3">
                  <FormField label="From" name="from_date"><Input id="from_date" name="from_date" type="date" required defaultValue={editing?.from_date ?? `${mk}-${mk === today.slice(0, 7) ? today.slice(8) : "01"}`} /></FormField>
                  <FormField label="To" name="to_date"><Input id="to_date" name="to_date" type="date" defaultValue={editing?.to_date} /></FormField>
                  <FormField label="Start time" name="start_time"><Input id="start_time" name="start_time" type="time" defaultValue={editing && !editing.all_day ? editing.start_time : ""} /></FormField>
                  <FormField label="End time" name="end_time"><Input id="end_time" name="end_time" type="time" defaultValue={editing && !editing.all_day ? editing.end_time : ""} /></FormField>
                </div>
                <FormField label="Who sees it" name="audience">
                  <Select id="audience" name="audience" defaultValue={editing?.audience ?? "all"}>
                    {Object.entries(AUDIENCES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </Select>
                </FormField>
                <FormField label="Details (optional)" name="description"><Textarea id="description" name="description" rows={3} maxLength={2000} defaultValue={editing?.description} /></FormField>
                <label className="flex items-center gap-2 text-[12px] text-ink"><input type="checkbox" name="notify" defaultChecked={!editing} /> Notify everyone who can see it</label>
                <div className="flex gap-2">
                  <SubmitButton pendingText="Saving…">{editing ? "Save changes" : "Add to calendar"}</SubmitButton>
                  <ButtonLink variant="secondary" href={`/calendar?m=${mk}`}>Cancel</ButtonLink>
                </div>
              </form>
            </Card>
          )}
          <Card className="p-5">
            <CardHeader title="Coming up" subtitle="Next dates for you" />
            {upcoming.length ? (
              <ul className="mt-3 divide-y divide-line">
                {upcoming.map((e) => (
                  <li key={e.id} className="flex items-start gap-3 py-2 text-[12px]">
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot[kindOf(e.kind).tone]}`} />
                    <span><span className="font-bold text-ink">{e.title}</span><span className="block text-muted">{when(e)}</span></span>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-3 text-[12px] text-muted">No upcoming dates.</p>}
          </Card>
          <Card className="p-5">
            <CardHeader title="Key" />
            <ul className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-ink">
              {EDITABLE_KINDS.map((k) => <li key={k} className="flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${dot[KINDS[k].tone]}`} />{KINDS[k].label}</li>)}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
