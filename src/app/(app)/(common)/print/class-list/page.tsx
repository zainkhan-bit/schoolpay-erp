import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintToolbar, SchoolBanner } from "@/components/print/print-kit";
import { requireSchoolUser } from "@/lib/auth";
import { date } from "@/lib/format";
import { classList, printableSections, schoolHead } from "@/lib/queries/print";

export const metadata: Metadata = { title: "Print class lists · School Pay" };

/** Class lists, one page per section, with optional blank columns for ticking (books, forms, fees received…). */
export default async function PrintClassList({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireSchoolUser(["school_admin", "teacher"]);
  const sp = await searchParams;
  const [sections, head] = await Promise.all([printableSections(user), schoolHead(user.schoolId)]);
  const picked = sp.section === "all" ? sections : sections.filter((s) => s.id === Number(sp.section));
  if (!picked.length) notFound();
  const blanks = Math.min(8, Math.max(0, Number(sp.blanks) || 0));
  const title = (typeof sp.title === "string" ? sp.title.trim().slice(0, 60) : "") || "Class list";
  const lists = await Promise.all(picked.map(async (s) => ({ s, rows: await classList(s.id) })));
  const showContact = user.role === "school_admin";
  return (
    <>
      <PrintToolbar title={title} note={`${picked.length === 1 ? picked[0].label : `${picked.length} sections`} · one A4 page per section${blanks ? ` · ${blanks} blank column${blanks > 1 ? "s" : ""}` : ""}`} />
      {lists.map(({ s, rows }) => (
        <section key={s.id} className="sheet" aria-label={`${title} ${s.label}`}>
          <SchoolBanner head={head} title={title} right={<p className="text-[10px]">{s.label} · {rows.length} students</p>} />
          <table className="mt-3 w-full text-[10px]">
            <thead>
              <tr className="bg-[#f1f3f5] text-left text-[8.5px] uppercase">
                <th className="cell w-8">Roll</th><th className="cell">Student</th><th className="cell">Admission</th>
                {blanks === 0 && <><th className="cell">Gender</th><th className="cell">Date of birth</th><th className="cell">Guardian</th>{showContact && <th className="cell">Phone</th>}</>}
                {Array.from({ length: blanks }, (_, i) => <th key={i} className="cell w-14" />)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id}>
                  <td className="cell text-center">{r.roll_no ?? i + 1}</td><td className="cell font-bold">{r.full_name}</td><td className="cell">{r.admission_no}</td>
                  {blanks === 0 && <><td className="cell capitalize">{r.gender}</td><td className="cell">{r.date_of_birth ? date(r.date_of_birth + "T12:00:00") : "—"}</td><td className="cell">{r.guardian ?? "—"}</td>{showContact && <td className="cell">{r.phone ?? "—"}</td>}</>}
                  {Array.from({ length: blanks }, (_, j) => <td key={j} className="cell" />)}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}
