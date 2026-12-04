/** Simple vertical bar chart; the last bar is highlighted (Attendance trend). */
export function Bars({
  data,
  height = 120,
  format = (v: number) => String(v),
  highlightLast = true,
}: {
  data: { label: string; value: number }[];
  height?: number;
  format?: (v: number) => string;
  highlightLast?: boolean;
}) {
  const max = Math.max(...data.map((d) => d.value), 1);
  const min = Math.min(...data.map((d) => d.value));
  const floor = Math.max(0, min - (max - min) * 1.5 - 1);
  return (
    <div className="flex items-end gap-3" style={{ height: height + 40 }} role="img" aria-label={data.map((d) => `${d.label} ${format(d.value)}`).join(", ")}>
      {data.map((d, i) => {
        const h = Math.max(8, ((d.value - floor) / (max - floor)) * height);
        const hi = highlightLast && i === data.length - 1;
        return (
          <div key={d.label + i} className="flex flex-1 flex-col items-center justify-end gap-1">
            <span className="text-[10px] font-bold text-ink">{format(d.value)}</span>
            <span className={`w-full max-w-[34px] rounded-[8px] ${hi ? "bg-brand" : "bg-mint"}`} style={{ height: h }} />
            <span className="text-[10px] text-muted">{d.label}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Horizontal meter bar. */
export function Meter({ value, tone = "brand", label }: { value: number; tone?: "brand" | "amber" | "coral"; label?: string }) {
  const color = { brand: "bg-brand", amber: "bg-amber", coral: "bg-coral" }[tone];
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-canvas" role="meter" aria-label={label ?? `${Math.round(value)} percent`} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}
