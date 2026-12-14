export function markUnmarkedPresent(values: Record<number, string>): Record<number, string> {
  return Object.fromEntries(Object.entries(values).map(([id, status]) => [id, status || "present"]));
}

export function attendanceHealth(total: number, marked: number, present: number, closed: boolean) {
  if (closed) return { label: "School closed", score: null };
  if (!marked || !total) return { label: "Register not taken", score: null };
  if (marked < total) return { label: `${total - marked} unmarked`, score: null };
  const score = Math.min(100, (present / total) * 100);
  return { label: `${score.toFixed(1)}%`, score };
}
