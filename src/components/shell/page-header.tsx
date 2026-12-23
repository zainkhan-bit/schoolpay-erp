import Link from "next/link";
import type { ReactNode } from "react";
import { Avatar } from "@/components/ui/avatar";
import { getUser } from "@/lib/auth";
import { getSchoolContext, getUnreadCounts } from "@/lib/queries/context";
import { translate, translateNav } from "@/lib/i18n";
import { roleConfig } from "@/lib/roles";
import { BackLink } from "./back-link";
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
  const t = (label: string) => translate(user?.locale, label);
  const cfg = user ? roleConfig[user.role] : null;
  const [ctx, unread] = user ? await Promise.all([getSchoolContext(user.schoolId), getUnreadCounts(user.id)]) : [null, null];
  const crumb = breadcrumb ?? (cfg ? `${t(cfg.breadcrumb)} / ${ctx?.campus ?? t("All schools")}` : "");
  const searchable = user && user.role !== "parent" && user.role !== "student";

  return (
    <header data-app-header className="no-print mb-[25px] border-b border-line pb-[7px]">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 pt-[2px]">
          {cfg && <BackLink home={cfg.home} texts={{ back: t("Back"), to: t("Back to {page}") }} links={[{ href: cfg.home, label: t("dashboard") }, ...translateNav(cfg.nav, user?.locale ?? "en").flatMap((g) => g.items)]} />}
          <p className="text-[11px] font-bold text-brand uppercase">{crumb}</p>
          <h1 className="mt-2 text-[30px] leading-[normal] font-bold text-ink">{typeof title === "string" ? t(title) : title}</h1>
          {subtitle && <p className="mt-[6px] mb-2 text-[12px] text-muted">{typeof subtitle === "string" ? t(subtitle) : subtitle}</p>}
        </div>
        {user && cfg && (
          <div className="no-print flex flex-wrap items-center gap-3">
            <details name="workspace-header-panel" className="relative">
              <summary aria-label={t("Academic year")} className="flex size-[44px] cursor-pointer list-none items-center justify-center rounded-12 border border-line bg-paper text-ink shadow-card hover:border-brand [&::-webkit-details-marker]:hidden">
                <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <rect x="3" y="5" width="18" height="16" rx="2" />
                  <path d="M8 3v4m8-4v4M3 10h18m-13 5h2m4 0h2" />
                </svg>
              </summary>
              <div className="anim-pop absolute start-0 z-40 mt-2 w-max sm:start-auto sm:end-0 max-w-[min(240px,70vw)] rounded-16 border border-line bg-paper p-3 shadow-card">
                <p className="text-[12px] font-bold text-ink">{ctx ? `${t("Academic year")} ${ctx.yearName}` : t("All tenants")}</p>
                <p className="text-[11px] text-muted">{ctx ? `${ctx.campus} · ${ctx.term}` : t("School Pay platform")}</p>
              </div>
            </details>
            {searchable && <GlobalSearch locale={user.locale} />}
            <Link
              href="/inbox"
              aria-label={`${t("Inbox")}${unread?.messages ? ` (${unread.messages})` : ""}`}
              className="relative flex size-[44px] items-center justify-center rounded-12 border border-line bg-paper text-ink shadow-card hover:border-brand"
            >
              <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 4h16v16H4zM4 13h4l2 3h4l2-3h4" />
              </svg>
              {!!unread?.messages && <span className="absolute top-[10px] end-[11px] size-2 rounded-full bg-coral" />}
            </Link>
            <Link
              href="/notifications"
              aria-label={`${t("Notifications")}${unread?.notifications ? ` (${unread.notifications})` : ""}`}
              className="relative flex size-[44px] items-center justify-center rounded-12 border border-line bg-paper text-ink shadow-card hover:border-brand"
            >
              <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" />
                <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              </svg>
              {!!unread?.notifications && <span className="absolute top-[10px] end-[11px] size-2 rounded-full bg-coral" />}
            </Link>
            <details name="workspace-header-panel" className="relative">
              <summary aria-label={t("Your account")} className="flex size-[44px] cursor-pointer list-none items-center justify-center rounded-12 border border-line bg-paper shadow-card hover:border-brand [&::-webkit-details-marker]:hidden">
                <Avatar name={user.name} size={28} />
              </summary>
              <div className="anim-pop absolute end-0 z-40 mt-2 w-[240px] rounded-16 border border-line bg-paper p-3 shadow-card">
                <p className="px-2 text-[12px] font-bold text-ink">{user.name}</p>
                <p className="px-2 text-[11px] text-muted">{t(cfg.label)}</p>
                <ul className="mt-2 text-[12px] font-bold">
                  {[["My profile", "/account"], ["Change password", "/account#password"], ["Language preferences", "/account/language"], ...(user.schoolId && user.role !== "parent" && user.role !== "student" ? [["Switch campus", "/account/campus"]] : []), ["Help & support", "/support"]].map(([label, href]) => (
                    <li key={href}><Link href={href} className="block rounded-12 px-2 py-2 text-ink hover:bg-canvas">{t(label)}</Link></li>
                  ))}
                  <li className="mt-1 border-t border-line pt-1"><Link href="/sign-out" prefetch={false} className="block rounded-12 px-2 py-2 text-[#a23b22] hover:bg-coral-soft">{t("Sign out")}</Link></li>
                </ul>
              </div>
            </details>
          </div>
        )}
      </div>
      {actions && <div className="no-print mt-3 flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
