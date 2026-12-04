import type { ReactNode } from "react";

/** Centered single-card screen used for session, connection and service states (UX priority frames). */
export function StatePage({ eyebrow, title, body, children, footer = "Need help? Contact your school administrator." }: { eyebrow: string; title: string; body: ReactNode; children?: ReactNode; footer?: ReactNode }) {
  return (
    <main id="main" className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-[480px] rounded-16 border border-line bg-paper p-8 shadow-card">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-brand text-[14px] font-bold text-paper">SP</span>
          <span className="text-[18px] font-bold text-ink">School Pay</span>
        </div>
        <p className="mt-6 text-[11px] font-bold text-brand uppercase">{eyebrow}</p>
        <h1 className="mt-2 text-[24px] leading-tight font-bold text-ink">{title}</h1>
        <div className="mt-2 text-[13px] text-muted">{body}</div>
        {children && <div className="mt-6">{children}</div>}
        {footer && <p className="mt-6 border-t border-line pt-4 text-[11px] text-muted">{footer}</p>}
      </div>
    </main>
  );
}
