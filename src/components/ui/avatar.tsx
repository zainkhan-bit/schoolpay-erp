import { initials } from "@/lib/format";

export function Avatar({ name, size = 36, tone = "mint" }: { name: string; size?: number; tone?: "mint" | "brand" }) {
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold ${tone === "brand" ? "bg-brand text-paper" : "bg-mint text-brand"}`}
      style={{ width: size, height: size, fontSize: Math.max(10, size * 0.32) }}
    >
      {initials(name)}
    </span>
  );
}
