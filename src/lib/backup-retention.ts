/** Which school backups may be deleted. Pure, so the rule can be tested without files. */
export const KEEP = { days: 14, weeks: 8, months: 12 };
type Item = { id: number; captured_at: Date };

/**
 * Keeps the newest backup of each of the last 14 days, 8 weeks and 12 months, counted from the days that have one, so a school
 * whose backups stopped keeps its old ones. The newest is always kept.
 */
export function expired(backups: Item[], keep = KEEP): number[] {
  const newest = backups.toSorted((a, b) => b.captured_at.getTime() - a.captured_at.getTime()), stay = new Set<number>(newest.slice(0, 1).map((b) => b.id));
  const day = (d: Date) => d.toISOString().slice(0, 10), week = (d: Date) => String(Math.floor((d.getTime() / 86_400_000 + 3) / 7)), month = (d: Date) => d.toISOString().slice(0, 7);
  for (const [bucket, count] of [[day, keep.days], [week, keep.weeks], [month, keep.months]] as const) {
    const seen = new Set<string>();
    for (const b of newest) {
      const key = bucket(b.captured_at);
      if (seen.has(key)) continue;
      if (seen.size === count) break;
      seen.add(key);
      stay.add(b.id);
    }
  }
  return newest.filter((b) => !stay.has(b.id)).map((b) => b.id);
}
