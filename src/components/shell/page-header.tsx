import Link from "next/link";
import type { ReactNode } from "react";
import { Avatar } from "@/components/ui/avatar";
import { getUser } from "@/lib/auth";
import { getSchoolContext, getUnreadCounts } from "@/lib/queries/context";
import { roleConfig } from "@/lib/roles";
import { GlobalSearch } from "./global-search";

/** Breadcrumb, title and subtitle, with the context, search, alerts and profile cluster (Command Center header). */
export async function PageHeader({
  title,
  subtitle,
  breadcrumb,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  breadcrumb?: string;
  actions?: ReactNode;
}) {
  const user = await getUser();
  const cfg = user ? roleConfig[user.role] : null;
  const [ctx, unread] = user ? await Promise.all([getSchoolContext(user.schoolId), getUnreadCounts(user.id)]) : [null, null];
  const crumb = breadcrumb ?? (cfg ? `${cfg.breadcrumb} / ${ctx?.campus ?? "All schools"}` : "");
  const searchable = user && user.role !== "parent" && user.role !== "student";

  return (
    <header data-app-header className="no-print mb-[25px] border-b border-line pb-[7px]">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 pt-[2px]">
          <p className="text-[11px] font-bold text-brand uppercase">{crumb}</p>
          <h1 className="mt-2 text-[30px] leading-[normal] font-bold text-ink">{title}</h1>
          {subtitle && <p className="mt-[6px] mb-2 text-[12px] text-muted">{subtitle}</p>}
        </div>
        {user && cfg && (
          <div className="no-print flex flex-wrap items-center gap-3">
            <div className="hidden h-[44px] flex-col justify-center rounded-12 border border-line bg-paper px-[14px] shadow-card xl:flex">
              <p className="text-[11px] font-bold text-ink">{ctx ? `AY ${ctx.yearName}` : "All tenants"}</p>
              <p className="text-[10px] text-muted">{ctx ? `${ctx.campus} · ${ctx.term}` : "School Pay platform"}</p>
            </div>
            {searchable && <GlobalSearch />}
            <Link
              href="/notifications"
              aria-label={`Notifications${unread?.notifications ? `, ${unread.notifications} unread` : ""}`}
              className="relative flex size-[44px] items-center justify-center rounded-12 border border-line bg-paper text-ink shadow-card hover:border-brand"
            >
              <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" />
                <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              </svg>
              {!!unread?.notifications && <span className="absolute top-[10px] right-[11px] size-2 rounded-full bg-coral" />}
            </Link>
            <Link href="/account" className="flex h-[44px] items-center gap-2 rounded-12 border border-line bg-paper pr-4 pl-[8px] shadow-card hover:border-brand">
              <Avatar name={user.name} size={28} />
              <span className="leading-tight">
                <span className="block text-[12px] font-bold text-ink">{user.name}</span>
                <span className="block text-[10px] text-muted">{cfg.label}</span>
              </span>
            </Link>
          </div>
        )}
      </div>
      {actions && <div className="no-print mt-3 flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
