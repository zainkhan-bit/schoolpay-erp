import { ArrowLink } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Ring } from "@/components/ui/ring";
import { saveRegister } from "@/lib/actions/attendance";
import { hm } from "@/lib/format";
import { getRegister, getSchoolAttendancePct, getSectionInfo } from "@/lib/queries/attendance";
import { RegisterForm } from "./register-form";

/** Attendance register (Figma 11 / 25): controls, today's summary and the student register. */
export async function AttendanceRegister({ schoolId, sectionId, onDate, today, picker, reportHref }: {
  schoolId: number; sectionId: number; onDate: string; today: string; picker: React.ReactNode; reportHref: string;
}) {
  const [info, rows, schoolPct] = await Promise.all([getSectionInfo(schoolId, sectionId, onDate), getRegister(sectionId, onDate), getSchoolAttendancePct(schoolId, onDate)]);
  if (!info) return null;
  const c = { present: 0, absent: 0, late: 0, leave: 0 };
  rows.forEach((r) => { if (r.status && r.status in c) c[r.status as keyof typeof c]++; });
  const marked = c.present + c.absent + c.late + c.leave;
  const pct = marked ? ((c.present + c.late) / marked) * 100 : 0;
  const diff = schoolPct !== null && marked ? pct - schoolPct : null;
  const dateLabel = new Date(onDate + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }).toUpperCase();

  return (
    <>
      <Card className="flex flex-wrap items-center gap-4 p-5">
        <div className="min-w-[220px] flex-1">
          <p className="text-[20px] font-bold text-ink">{info.label}</p>
          <p className="mt-1 text-[12px] text-muted">Class teacher: {info.class_teacher ?? "—"}{info.regular_teacher && info.regular_teacher !== info.class_teacher ? ` (for ${info.regular_teacher})` : ""} · {info.students} students</p>
        </div>
        <Badge>{dateLabel}</Badge>
        {picker}
      </Card>
      <div className="mt-5 grid gap-4 xl:grid-cols-[316px_minmax(0,1fr)]">
        <Card className="order-last h-fit p-5 xl:order-none">
          <h2 className="text-[18px] font-bold text-ink">{onDate === today ? "Today’s summary" : "Day summary"}</h2>
          <div className="mt-4 flex justify-center">
            <Ring value={pct} size={176} stroke={18} label={`${pct.toFixed(1)}% attendance`}>
              <span className="text-[28px] font-bold text-ink">{marked ? `${pct.toFixed(1)}%` : "—"}</span>
            </Ring>
          </div>
          <dl className="mt-6 grid grid-cols-3 text-center">
            <div><dd className="text-[22px] font-bold text-ink">{c.present + c.late}</dd><dt className="text-[11px] text-muted">Present</dt></div>
            <div><dd className="text-[22px] font-bold text-ink">{c.absent}</dd><dt className="text-[11px] text-muted">Absent</dt></div>
            <div><dd className="text-[22px] font-bold text-ink">{c.leave}</dd><dt className="text-[11px] text-muted">Leave</dt></div>
          </dl>
          <dl className="mt-6 text-[12px]">
            <div className="flex justify-between border-b border-line py-2"><dt className="font-bold text-ink">Missing attendance</dt><dd className="font-bold">{rows.length - marked}</dd></div>
            <div className="flex justify-between py-2"><dt className="font-bold text-ink">Late arrivals</dt><dd className="font-bold">{c.late}</dd></div>
          </dl>
          <div className="mt-4 rounded-12 bg-mint p-4">
            <p className="text-[13px] font-bold text-brand-dark">
              {!marked ? "Register not taken yet" : pct >= 90 ? "Class attendance is healthy" : "Attendance needs follow-up"}
            </p>
            {diff !== null && (
              <p className="mt-1 text-[11px] text-muted">{Math.abs(diff).toFixed(1)}% {diff >= 0 ? "above" : "below"} the school average today.</p>
            )}
            <ArrowLink href={reportHref} className="mt-3 inline-block">Monthly report</ArrowLink>
          </div>
        </Card>
        <Card className="p-5">
          <RegisterForm
            key={`${sectionId}-${onDate}`}
            action={saveRegister.bind(null, sectionId, onDate)}
            rows={rows.map((r) => ({ ...r, time: r.marked_at ? hm(r.marked_at) : null }))}
          />
        </Card>
      </div>
    </>
  );
}
