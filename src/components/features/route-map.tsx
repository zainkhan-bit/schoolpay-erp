import { plain, type Say } from "@/lib/family-language";

/** Figma 80: route schematic (not to scale). Stops are spaced evenly along the line; the bus sits at the trip's progress. */
export function RouteMap({ stops, progress, busLabel, online = true, t = plain, end = t("Main campus") }: {
  t?: Say;
  stops: { name: string; pickup_time: string; state?: "departed" | "next" | "upcoming" }[];
  progress?: number | null;
  busLabel?: string;
  online?: boolean;
  end?: string | null;
}) {
  const all = end ? [...stops, { name: end, pickup_time: "", state: undefined }] : stops;
  if (!all.length) return <div className="flex h-[200px] items-center justify-center rounded-12 bg-canvas text-[12px] text-muted">{t("No stops on this route yet.")}</div>;
  const W = 760, H = 260, pad = 60;
  const step = all.length > 1 ? (W - 2 * pad) / (all.length - 1) : 0;
  const pt = (i: number) => ({ x: pad + i * step, y: H / 2 + (i % 2 ? -28 : 28) });
  const at = (p: number) => {
    const seg = Math.max(0, Math.min(1, p)) * (all.length - 1), i = Math.min(all.length - 2, Math.floor(seg)), f = seg - i;
    if (all.length < 2) return pt(0);
    const a = pt(i), b = pt(i + 1);
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  };
  const bus = progress != null ? at(progress) : null;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("Route schematic")} className="w-full rounded-12 bg-canvas" style={{ direction: "ltr" }}>
      <defs><pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" fill="none" stroke="#e3e8e6" strokeWidth="1" /></pattern></defs>
      <rect width={W} height={H} fill="url(#grid)" />
      <polyline points={all.map((_, i) => `${pt(i).x},${pt(i).y}`).join(" ")} fill="none" stroke="#0d5f59" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" opacity="0.85" />
      {all.map((s, i) => {
        const p = pt(i), above = i % 2 === 1, last = end && i === all.length - 1;
        return (
          <g key={i}>
            <circle cx={p.x} cy={p.y} r={last ? 11 : 8} fill={s.state === "departed" || last ? "#0d5f59" : "#fff"} stroke="#0d5f59" strokeWidth="3" />
            <text x={p.x} y={above ? p.y - 34 : p.y + 30} fontSize="11.5" fontWeight="700" fill="#14302c" textAnchor="middle">{s.name}</text>
            {s.pickup_time && <text x={p.x} y={above ? p.y - 20 : p.y + 44} fontSize="10.5" fill="#5f716d" textAnchor="middle">{s.pickup_time}{s.state === "departed" ? " · " + t("Departed") : s.state === "next" ? " · " + t("Next") : ""}</text>}
          </g>
        );
      })}
      {bus && (
        <g>
          <circle cx={bus.x} cy={bus.y} r="17" fill={online ? "#f08a5d" : "#9aa8a5"} opacity="0.3" />
          <rect x={bus.x - 13} y={bus.y - 9} width="26" height="18" rx="5" fill={online ? "#e2683c" : "#7d8b88"} />
          <text x={bus.x} y={bus.y + 4} fontSize="9" fontWeight="700" fill="#fff" textAnchor="middle">{t("BUS")}</text>
          {busLabel && <text x={bus.x} y={bus.y + (bus.y > H / 2 ? -22 : 30)} fontSize="10.5" fontWeight="700" fill="#a23b22" textAnchor="middle">{busLabel}</text>}
        </g>
      )}
      <text x={W - 12} y={H - 10} fontSize="10" fill="#5f716d" textAnchor="end">{t("Route schematic · not to scale")}</text>
    </svg>
  );
}
