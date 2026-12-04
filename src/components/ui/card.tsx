import type { ComponentProps } from "react";

/** White surface with the design's line border, 16px radius and soft shadow. */
export function Card({ className = "", ...props }: ComponentProps<"section">) {
  return (
    <section
      className={`rounded-16 border border-line bg-paper shadow-card ${className}`}
      {...props}
    />
  );
}

export function CardTitle({ className = "", ...props }: ComponentProps<"h2">) {
  return <h2 className={`text-[18px] font-bold text-ink ${className}`} {...props} />;
}
