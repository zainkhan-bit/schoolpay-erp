import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintToolbar, SchoolBanner } from "@/components/print/print-kit";
import { requireSchoolUser } from "@/lib/auth";
import { attendanceMonth, classList, printableSections, schoolHead } from "@/lib/queries/print";

export const metadata: Metadata = { title: "Print attendance registers · School Pay" };

const MARK: Record<string, string> = { present: "P", absent: "A", late: "L", leave: "Lv" };

/** Monthly attendance register: filled in from the database for past days, blank for the rest, one landscape page per section. */
export default async function PrintAttendance({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireSchoolUser(["school_admin", "teacher"]);
  const sp = await searchParams;
  const month = typeof sp.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month) ? sp.month : new Date().toISOString().slice(0, 7);
  const [sections, head] = await Promise.all([printableSections(user), schoolHead(user.schoolId)]);
  const picked = sp.section === "all" ? sections : sections.filter((s) => s.id === Number(sp.section));
  if (!picked.length) notFound();
  const blank = sp.blank === "1";
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const dow = (d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const label = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const data = await Promise.all(picked.map(async (s) => {
    const [rows, marks] = await Promise.all([classList(s.id, month), blank ? Promise.resolve([]) : attendanceMonth(s.id, month)]);
    const map = new Map(marks.map((x) => [`${x.student_id}:${x.day}`, x.status]));
    return { s, rows, map };
  }));
  return (
    <>
      <PrintToolbar title={`Attendance register · ${label}`} note={`${picked.length === 1 ? picked[0].label : `${picked.length} sections`} · ${blank ? "blank register" : "filled from saved attendance"} · A4 landscape`} />
      {data.map(({ s, rows, map }) => (
        <section key={s.id} className="sheet sheet-landscape" aria-label={`Attendance register ${s.label}`}>
          <SchoolBanner head={head} title="Attendance register" right={<p className="text-[10px]">{s.label} · {label}</p>} />
          <table className="mt-2 w-full table-fixed text-[8px] leading-none">
            <thead>
              <tr className="bg-[#f1f3f5]">
                <th className="cell w-6">#</th><th className="cell w-32 text-left">Student</th>
                {Array.from({ length: days }, (_, i) => <th key={i} className={`cell ${dow(i + 1) === 0 ? "bg-[#e3e6ea]" : ""}`}>{i + 1}</th>)}
                <th className="cell w-6">P</th><th className="cell w-6">A</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                let p = 0, a = 0;
                const cells = Array.from({ length: days }, (_, d) => {
                  const st = map.get(`${r.id}:${d + 1}`);
                  if (st === "present" || st === "late") p++;
                  if (st === "absent") a++;
                  return <td key={d} className={`cell h-[13px] text-center ${dow(d + 1) === 0 ? "bg-[#e3e6ea]" : ""} ${st === "absent" ? "font-bold" : ""}`}>{st ? MARK[st] : ""}</td>;
                });
                return (
                  <tr key={r.id}>
                    <td className="cell text-center">{r.roll_no ?? i + 1}</td><td className="cell truncate font-bold">{r.full_name}</td>
                    {cells}
                    <td className="cell text-center">{blank ? "" : p}</td><td className="cell text-center">{blank ? "" : a}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-[8px] text-[#555]">P present · A absent · L late · Lv leave · shaded columns are Sundays</p>
        </section>
      ))}
    </>
  );
}
