import type { ComponentProps, ReactNode } from "react";
import { FieldCheck } from "./field-check";

const control =
  "w-full rounded-12 border border-line bg-paper px-3 text-[13px] text-ink outline-none transition-colors placeholder:text-muted focus:border-brand disabled:bg-canvas aria-[invalid=true]:border-coral";

export function Label({ children, htmlFor, hint }: { children: ReactNode; htmlFor?: string; hint?: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-[6px] block text-[10px] font-bold text-muted uppercase">
      {children}
      {hint && <span className="ml-1 font-normal normal-case">{hint}</span>}
    </label>
  );
}

export function Input({ className = "", ...props }: ComponentProps<"input">) {
  return <input className={`h-[44px] ${control} ${className}`} {...props} />;
}
export function Select({ className = "", ...props }: ComponentProps<"select">) {
  return <select className={`h-[44px] ${control} ${className}`} {...props} />;
}
export function Textarea({ className = "", ...props }: ComponentProps<"textarea">) {
  return <textarea className={`py-2 ${control} ${className}`} {...props} />;
}

/** Label + control + error in one block. */
export function FormField({
  label,
  name,
  error,
  hint,
  children,
  className = "",
}: {
  label: string;
  name: string;
  error?: string | string[];
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const msg = Array.isArray(error) ? error[0] : error;
  return (
    <div className={className}>
      <Label htmlFor={name} hint={hint}>
        {label}
      </Label>
      {children}
      {!msg && <FieldCheck name={name} label={label} />}
      {msg && (
        <p id={`${name}-error`} className="mt-1 text-[11px] font-bold text-[#a23b22]">
          {msg}
        </p>
      )}
    </div>
  );
}

export function Notice({ tone = "mint", children }: { tone?: "mint" | "amber" | "coral" | "blue"; children: ReactNode }) {
  const t = { mint: "bg-mint text-brand", amber: "bg-amber-soft text-[#8a5a12]", coral: "bg-coral-soft text-[#a23b22]", blue: "bg-blue-soft text-[#1d4f91]" }[tone];
  return (
    <div role={tone === "coral" ? "alert" : "status"} className={`anim-fade-down rounded-12 px-4 py-3 text-[12px] font-bold ${t}`}>
      {children}
    </div>
  );
}
