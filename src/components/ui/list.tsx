import type { ReactNode } from "react";

/** "ITEM / DETAIL / STATUS / ACTION" record list used by the module screens (Figma 17–23). */
const COLS = "grid-cols-[1.3fr_1.6fr_110px_120px]";
export const WIDE_ACTION = "grid-cols-[110px_1.6fr_100px_240px]";

export function RecordList({ head = ["Item", "Detail", "Status", "Action"], children, empty, cols = COLS }: { head?: string[]; children: ReactNode; empty?: ReactNode; cols?: string }) {
  const hasChildren = Array.isArray(children) ? children.length > 0 : !!children;
  return (
    <div className="mt-4 overflow-x-auto">
      <div className="min-w-[560px]">
        <div className={`grid ${cols} rounded-12 bg-canvas px-4 py-[10px] text-[10px] font-bold text-muted uppercase`} role="row">
          {head.map((h) => <span key={h} role="columnheader">{h}</span>)}
        </div>
        <ul>{hasChildren ? children : <li className="px-4 py-10 text-center text-[12px] text-muted">{empty ?? "Nothing here yet."}</li>}</ul>
      </div>
    </div>
  );
}

export function RecordRow({ item, detail, status, action, cols = COLS }: { item: ReactNode; detail: ReactNode; status: ReactNode; action: ReactNode; cols?: string }) {
  return (
    <li className={`grid min-h-14 ${cols} items-center gap-2 border-b border-line px-4 py-2 text-[12px] last:border-0`}>
      <span className="font-bold text-ink">{item}</span>
      <span className="text-muted">{detail}</span>
      <span>{status}</span>
      <span className="text-right">{action}</span>
    </li>
  );
}

/** Side card with a list of action links (Figma "Quick actions"). */
export function ActionList({ items }: { items: { label: string; href: string }[] }) {
  return (
    <ul className="mt-3">
      {items.map((i) => (
        <li key={i.label}>
          <a href={i.href} className="flex items-center justify-between border-b border-line py-3 text-[12px] font-bold text-ink last:border-0 hover:text-brand">
            {i.label} <span aria-hidden className="text-brand">→</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
