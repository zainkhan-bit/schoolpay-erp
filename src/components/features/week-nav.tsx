import Link from "next/link";
import { addDays } from "@/lib/date-range";

/** Previous, this and next week, with the dates of the week shown. */
export function WeekNav({ monday, current, href }: { monday: string; current: string; href: (monday: string) => string }) {
  const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const link = "text-[11px] font-bold text-brand hover:underline";
  return (
    <nav aria-label="Week" className="flex flex-wrap items-center gap-3 text-[12px]">
      <Link className={link} href={href(addDays(monday, -7))}>Previous week</Link>
      <span className="font-bold text-ink">{short(monday)} to {short(addDays(monday, 5))}</span>
      <Link className={link} href={href(addDays(monday, 7))}>Next week</Link>
      {monday !== current && <Link className={link} href={href(current)}>This week</Link>}
    </nav>
  );
}
