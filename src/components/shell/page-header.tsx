import type { ReactNode } from "react";

/** Breadcrumb, title, subtitle and the academic-context card shared by every screen. */
export function PageHeader({
  breadcrumb,
  title,
  subtitle,
  role,
}: {
  breadcrumb: string;
  title: string;
  subtitle: ReactNode;
  role: string;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-[7px]">
      <div className="pt-[2px]">
        <p className="text-[11px] font-bold uppercase text-brand">{breadcrumb}</p>
        <h1 className="mt-2 text-[30px] font-bold leading-[normal] text-ink">{title}</h1>
        <p className="mt-[6px] text-[12px] text-muted">{subtitle}</p>
      </div>
      <div className="flex h-[54px] w-[288px] items-center justify-between rounded-16 border border-line bg-paper px-[13px] shadow-card">
        <div>
          <p className="text-[11px] font-bold text-ink">AY 2026–27</p>
          <p className="mt-[4px] text-[10px] text-muted">Main campus · Term 2</p>
        </div>
        <p className="text-[10px] font-bold text-brand">{role}</p>
      </div>
    </header>
  );
}
