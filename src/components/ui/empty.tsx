import type { ReactNode } from "react";

export function EmptyState({ title, body, action }: { title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-16 border border-dashed border-line bg-canvas px-6 py-12 text-center">
      <span aria-hidden className="mb-3 flex size-12 items-center justify-center rounded-full bg-mint text-[20px] text-brand">
        ✦
      </span>
      <p className="text-[15px] font-bold text-ink">{title}</p>
      {body && <p className="mt-1 max-w-[420px] text-[12px] text-muted">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
