import type { ComponentProps, ReactNode } from "react";

/** White surface with the design's line border, 16px radius and soft shadow. */
export function Card({ className = "", ...props }: ComponentProps<"section">) {
  return <section className={`min-w-0 rounded-16 border border-line bg-paper shadow-card ${className}`} {...props} />;
}

export function CardTitle({ className = "", ...props }: ComponentProps<"h2">) {
  return <h2 className={`text-[18px] font-bold text-ink ${className}`} {...props} />;
}

/** Title + optional subtitle on the left, action on the right. */
export function CardHeader({ title, subtitle, action }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <CardTitle>{title}</CardTitle>
        {subtitle && <p className="mt-1 text-[11px] text-muted">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0 pt-1">{action}</div>}
    </div>
  );
}
