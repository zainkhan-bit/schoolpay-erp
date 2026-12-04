import type { ReactNode } from "react";

type Tone = "mint" | "blue";

const tones: Record<Tone, string> = {
  mint: "bg-mint",
  blue: "bg-blue",
};

/** Pill label (Figma: 24px tall, 10px bold brand text). */
export function Badge({ tone = "mint", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-6 items-center rounded-full px-2 text-[10px] font-bold text-brand ${tones[tone]}`}
    >
      {children}
    </span>
  );
}
