import type { ComponentProps } from "react";

type Variant = "primary" | "secondary";

const variants: Record<Variant, string> = {
  primary: "border-brand bg-brand text-paper hover:bg-brand/90",
  secondary: "border-line bg-paper text-ink hover:bg-canvas",
};

/** Figma "Primary action": 42px tall, 12px radius, 12px bold label. */
export function Button({
  variant = "primary",
  className = "",
  ...props
}: ComponentProps<"button"> & { variant?: Variant }) {
  return (
    <button
      className={`h-[42px] rounded-12 border px-4 text-[12px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-60 ${variants[variant]} ${className}`}
      {...props}
    />
  );
}
