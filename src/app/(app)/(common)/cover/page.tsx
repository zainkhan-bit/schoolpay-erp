import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { RecordList, RecordRow, WIDE_ACTION } from "@/components/ui/list";
import { StatCard, StatGrid } from "@/components/ui/stat";
import { SubmitButton } from "@/components/ui/submit";
import { assignCoverTeacher, autoAssignCovers, removeCoverTeacher } from "@/lib/actions/cover";
import { requireCoverManager } from "@/lib/cover-access";
import { longDate, todayISO } from "@/lib/format";
import { loadCoverPlan } from "@/lib/queries/cover";
import { ConfirmButton } from "@/components/ui/confirm-button";

export const metadata: Metadata = { title: "Cover & substitutes · School Pay" };

const ERR: Record<string, string> = { busy: "That teacher is not free in this period any more. Pick another.", missing: "That lesson no longer needs cover." };
const shift = (day: string, n: number) => new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);

export default async function CoverPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireCoverManager();
  const sp = await searchParams;
  const today = todayISO();
  const day = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : today;
  const plan = await loadCoverPlan(user.schoolId, day);
  const open = plan.periods.filter((p) => !p.coverTeacherId);
  const covered = plan.periods.length - open.length;
  const days = Array.from({ length: 7 }, (_, i) => shift(today, i));
  return (
    <>
      <PageHeader title="Cover & substitutes" subtitle="When a teacher is on leave or absent, choose who takes each of their lessons. The substitute is notified straight away." actions={<ButtonLink href="/cover/assignments" variant="secondary" size="sm">Teacher assignments</ButtonLink>} />
      {typeof sp.error === "string" && <div className="mb-4"><Notice tone="coral">{ERR[sp.error] ?? "Something went wrong."}</Notice></div>}
      {sp.assigned && <div className="mb-4"><Notice>Substitute assigned and notified.</Notice></div>}
      {sp.removed && <div className="mb-4"><Notice>Cover removed and the teacher told.</Notice></div>}
      {typeof sp.auto === "string" && <div className="mb-4"><Notice tone={sp.left && sp.left !== "0" ? "amber" : "mint"}>{sp.auto} lesson{sp.auto === "1" ? "" : "s"} covered automatically.{sp.left && sp.left !== "0" ? ` ${sp.left} still need someone: no free teacher in those periods.` : ""}</Notice></div>}

      <nav aria-label="Choose a day" className="mb-6 flex flex-wrap items-center gap-2">
        {days.map((d) => (
          <Link key={d} href={`/cover?date=${d}`} aria-current={d === day ? "date" : undefined}
            className={`press rounded-12 border px-3 py-2 text-[12px] font-bold ${d === day ? "border-brand bg-brand text-paper" : "border-line bg-paper text-ink hover:border-brand"}`}>
            {d === today ? "Today" : new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" })}
          </Link>
        ))}
        <form className="flex items-center gap-2">
          <label htmlFor="date" className="sr-only">Other date</label>
          <input id="date" name="date" type="date" defaultValue={day} className="h-9 rounded-12 border border-line bg-paper px-2 text-[12px]" />
          <Button size="sm" variant="secondary">Go</Button>
        </form>
      </nav>

      <StatGrid>
        <StatCard label="Teachers away" value={plan.absent.length} note={longDate(day)} tone={plan.absent.length ? "amber" : "brand"} />
        <StatCard label="Lessons affected" value={plan.periods.length} note="Periods they teach that day" tone="blue" />
        <StatCard label="Covered" value={covered} note="Substitute assigned" />
        <StatCard label="Still open" value={open.length} note={open.length ? "Need a substitute" : "Nothing left to do"} tone={open.length ? "coral" : "brand"} />
      </StatGrid>

      {plan.dow === 7 ? (
        <div className="mt-6"><Notice tone="blue">Sunday: no lessons, so no cover is needed.</Notice></div>
      ) : plan.holiday ? (
        <div className="mt-6"><Notice tone="blue">{plan.holiday}: the school calendar marks this day as a holiday, so no cover is needed.</Notice></div>
      ) : (
        <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_320px]">
          <Card className="p-5">
            <CardHeader
              title="Lessons that need a substitute"
              subtitle="Suggestions put teachers of the same subject first, then whoever has covered least this week"
              action={open.length ? <form action={autoAssignCovers.bind(null, day)}><SubmitButton size="sm" pendingText="Assigning…">Auto-assign all</SubmitButton></form> : null}
            />
            <RecordList cols={WIDE_ACTION} head={["Period", "Lesson", "Status", "Substitute"]} empty="No teacher who teaches that day is away. No cover needed.">
              {plan.periods.map((p) => (
                <RecordRow
                  cols={WIDE_ACTION}
                  key={p.slotId}
                  item={`P${p.period} · ${p.startsAt}`}
                  detail={<span>{p.section} · {p.subject}<span className="block text-muted">for {p.absentName}{p.note ? ` · ${p.note}` : ""}</span></span>}
                  status={p.coverTeacherId ? <Badge>Covered</Badge> : p.suggestions.length ? <Badge tone="coral">Open</Badge> : <Badge tone="amber">No one free</Badge>}
                  action={p.coverTeacherId ? (
                    <div className="flex items-center justify-end gap-2">
                      <span className="text-[11px] font-bold text-ink">{p.coverName}</span>
                      <form action={removeCoverTeacher.bind(null, day, p.slotId)}><ConfirmButton title={`Remove ${p.coverName} from this cover?`} body="The period will show as uncovered again." confirmLabel="Remove">Remove</ConfirmButton></form>
                    </div>
                  ) : p.suggestions.length ? (
                    <form action={assignCoverTeacher.bind(null, day, p.slotId)} className="flex flex-col items-end gap-1">
                      <div className="flex items-center gap-1">
                        <select aria-label={`Substitute for period ${p.period}, ${p.section}`} name="teacher_id" className="h-8 max-w-[170px] rounded-8 border border-line bg-paper px-1 text-[11px]">
                          {p.suggestions.map((t) => (
                            <option key={t.id} value={t.id}>{t.name}{t.sameSubject ? " ★" : ""} · {t.coversThisWeek} this wk</option>
                          ))}
                        </select>
                        <Button size="sm">Assign</Button>
                      </div>
                      <input name="note" aria-label="Note for the substitute" placeholder="Note (optional), e.g. worksheet on desk" className="h-7 w-[220px] rounded-8 border border-line bg-paper px-2 text-[11px]" />
                    </form>
                  ) : <span className="text-[11px] text-muted">Every teacher is busy in this period</span>}
                />
              ))}
            </RecordList>
            {plan.periods.some((p) => p.suggestions.some((s) => s.sameSubject)) && <p className="mt-3 text-[11px] text-muted">★ teaches the same subject</p>}
          </Card>
          <Card className="p-5">
            <CardHeader title="Teachers away" subtitle={longDate(day)} />
            {plan.absent.length ? (
              <ul className="mt-3 divide-y divide-line">
                {plan.absent.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 py-3 text-[12px]">
                    <span className="font-bold text-ink">{a.name}</span>
                    <Badge tone="amber">{a.reason}</Badge>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-3 text-[12px] text-muted">Everyone is in. Approved leave and absences marked by HR show up here automatically.</p>}
            <p className="mt-4 text-[11px] text-muted">When HR approves a teacher’s leave, you get a notification to plan cover for those days.</p>
          </Card>
        </div>
      )}
    </>
  );
}
