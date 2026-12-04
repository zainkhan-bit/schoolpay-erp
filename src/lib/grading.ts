export type GradeBand = { grade: string; min: number; remark: string };

export const DEFAULT_SCALE: GradeBand[] = [
  { grade: "A+", min: 90, remark: "Outstanding" },
  { grade: "A", min: 80, remark: "Excellent" },
  { grade: "B", min: 70, remark: "Very good" },
  { grade: "C", min: 60, remark: "Good" },
  { grade: "D", min: 50, remark: "Satisfactory" },
  { grade: "E", min: 40, remark: "Needs improvement" },
  { grade: "F", min: 0, remark: "Fail" },
];

export function gradeFor(percent: number | null | undefined, scale: GradeBand[] = DEFAULT_SCALE) {
  if (percent == null || Number.isNaN(percent)) return null;
  const sorted = [...scale].sort((a, b) => b.min - a.min);
  return sorted.find((b) => percent >= b.min) ?? sorted[sorted.length - 1];
}

/** Competition ranking (1, 2, 2, 4) by descending score. */
export function rank<T>(items: T[], score: (t: T) => number): Map<T, number> {
  const sorted = [...items].sort((a, b) => score(b) - score(a));
  const out = new Map<T, number>();
  sorted.forEach((t, i) => out.set(t, i > 0 && score(t) === score(sorted[i - 1]) ? out.get(sorted[i - 1])! : i + 1));
  return out;
}

export function parseScale(input: string): GradeBand[] | null {
  const rows = input.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const [grade, min, ...rest] = l.split(/\s*[,|]\s*/);
    return { grade, min: Number(min), remark: rest.join(", ") };
  });
  if (!rows.length || rows.some((r) => !r.grade || !Number.isFinite(r.min) || r.min < 0 || r.min > 100)) return null;
  return rows.sort((a, b) => b.min - a.min);
}
