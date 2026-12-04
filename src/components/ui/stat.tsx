import type { ReactNode } from "react";

/** KPI card (Figma "CC / Stat card"): brand left rule, label, LIVE pill, big value, note. */
export function StatCard({
  label,
  value,
  note,
  live = false,
  tone = "brand",
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  live?: boolean;
  tone?: "brand" | "amber" | "coral" | "blue";
}) {
  const rule = { brand: "bg-brand", amber: "bg-amber", coral: "bg-coral", blue: "bg-blue" }[tone];
  return (
    <div className="relative overflow-hidden rounded-16 border border-line bg-paper px-5 py-4 shadow-card">
      <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${rule}`} />
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-bold text-muted">{label}</p>
        {live && (
          <span className="rounded-full bg-mint px-2 py-[3px] text-[9px] font-bold text-brand">LIVE</span>
        )}
      </div>
      <p className="mt-2 text-[26px] leading-tight font-bold text-ink">{value}</p>
      {note && <p className="mt-2 text-[11px] text-muted">{note}</p>}
    </div>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{children}</div>;
}
