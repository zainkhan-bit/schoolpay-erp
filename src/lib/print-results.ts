import { gradeFor, rank, type GradeBand } from "./grading";
import type { CardMark, CardStudent, CardSubjectStat } from "./queries/print";

export type StudentResult = CardStudent & {
  marks: Map<number, CardMark>; obtained: number; total: number; percent: number | null; grade: string | null; remark: string | null; position: number; missing: number;
};

/** Combine a section's marks into per-student results with positions (pure, so it is unit tested). */
export function buildResults(students: CardStudent[], marks: CardMark[], subjects: CardSubjectStat[], scale: GradeBand[]): StudentResult[] {
  const byStudent = new Map<number, Map<number, CardMark>>();
  for (const m of marks) {
    if (!byStudent.has(m.student_id)) byStudent.set(m.student_id, new Map());
    byStudent.get(m.student_id)!.set(m.subject_id, m);
  }
  const rows = students.map((s) => {
    const mine = byStudent.get(s.id) ?? new Map<number, CardMark>();
    let obtained = 0, total = 0, missing = 0;
    for (const sub of subjects) {
      const m = mine.get(sub.subject_id);
      if (!m) continue;
      if (m.marks == null) { missing++; continue; }
      obtained += Number(m.marks);
      total += Number(m.max_marks);
    }
    const percent = total ? (obtained / total) * 100 : null;
    const g = gradeFor(percent, scale);
    return { ...s, marks: mine, obtained, total, percent, grade: g?.grade ?? null, remark: g?.remark ?? null, position: 0, missing };
  });
  const ranks = rank(rows, (r) => r.percent ?? -1);
  for (const r of rows) r.position = ranks.get(r)!;
  return rows;
}
