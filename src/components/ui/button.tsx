import Link from "next/link";
import type { ComponentProps } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "md" | "sm";

const variants: Record<Variant, string> = {
  primary: "border-brand bg-brand text-paper hover:bg-brand-dark",
  secondary: "border-line bg-paper text-ink hover:bg-canvas",
  ghost: "border-transparent bg-transparent text-brand hover:bg-mint",
  danger: "border-[#c9523a] bg-[#c9523a] text-paper hover:bg-[#a8432f]",
};
const sizes: Record<Size, string> = { md: "h-[42px] px-4 text-[12px]", sm: "h-8 px-3 text-[11px]" };

const base =
  "inline-flex items-center justify-center gap-2 rounded-12 border font-bold transition-colors whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-60";

/** Figma "Primary action": 42px tall, 12px radius, 12px bold label. */
export function Button({
  variant = "primary",
  size = "md",
  className = "",
  ...props
}: ComponentProps<"button"> & { variant?: Variant; size?: Size }) {
  return <button className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} {...props} />;
}

export function ButtonLink({
  variant = "primary",
  size = "md",
  className = "",
  ...props
}: ComponentProps<typeof Link> & { variant?: Variant; size?: Size }) {
  return <Link className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} {...props} />;
}

/** Inline "Action →" link used across cards. */
export function ArrowLink({ className = "", children, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link className={`text-[11px] font-bold whitespace-nowrap text-brand hover:underline ${className}`} {...props}>
      {children} <span aria-hidden>→</span>
    </Link>
  );
}
