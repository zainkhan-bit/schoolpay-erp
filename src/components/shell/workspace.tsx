import Link from "next/link";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { getUser, requireUser } from "@/lib/auth";
import { getSchoolContext, getUnreadCounts } from "@/lib/queries/context";
import { getSetting } from "@/lib/settings";
import { translate, translateNav, workspaceDirection } from "@/lib/i18n";
import { roleConfig, type Role } from "@/lib/roles";
import { SIDEBAR_COLLAPSED_COOKIE } from "@/lib/client-flags";
import { Avatar } from "@/components/ui/avatar";
import { redirect } from "next/navigation";
import { CommandPalette } from "./command-palette";
import { ConnectionBanner } from "./connection-banner";
import { WorkspaceFrame } from "./workspace-frame";

/** Authenticated app frame: role navigation + main column. */
export async function Workspace({ roles, children }: { roles: Role[]; children: ReactNode }) {
  await requireUser(roles);
  const user = (await getUser())!;
  if (process.env.MAINTENANCE_MODE === "1" && user.role !== "super_admin") redirect("/maintenance");
  const cfg = roleConfig[user.role];
  const [ctx, unread, localization] = await Promise.all([getSchoolContext(user.schoolId), getUnreadCounts(user.id), user.schoolId ? getSetting(user.schoolId, "localization") : null]);
  const initialCollapsed = (await cookies()).get(SIDEBAR_COLLAPSED_COOKIE)?.value === "1";
  const lapsed = ["expired", "past_due", "grace", "suspended"].includes(user.subscriptionState);
  const lapsedText = user.readOnly
    ? "Your school’s subscription has expired, so the workspace is read-only. All data is kept and can be viewed and exported."
    : user.subscriptionState === "grace"
      ? "Your school’s subscription period has ended. You are in the grace period; renew to avoid read-only mode."
      : "Your school’s subscription has an unpaid invoice.";
  const locale = user.locale === "ur" ? "ur" : "en";
  const t = (label: string) => translate(locale, label);
  const direction = workspaceDirection(locale, localization?.direction ?? "auto", localization?.rtlForUrdu);
  const nav = translateNav(cfg.nav, locale);

  return (
    <>
    <ConnectionBanner />
    <CommandPalette locale={locale} direction={direction} groups={nav} home={cfg.home} searchable={user.role !== "parent" && user.role !== "student"} />
    <WorkspaceFrame
        brandSubtitle={user.schoolName ?? "Platform"}
        groups={nav}
        home={cfg.home}
        initialCollapsed={initialCollapsed}
        locale={locale}
        direction={direction}
        footer={
          <>
          <div
            className="workspace-sidebar-context rounded-16 bg-canvas p-[14px]"
            title={ctx ? `Academic year ${ctx.yearName}, ${ctx.campus}` : "All tenants"}
          >
            <svg aria-hidden className="workspace-sidebar-compact-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
              <path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17M8 13h2M14 13h2" />
            </svg>
            <div className="workspace-sidebar-context-copy">
              {ctx ? (
                <>
                  <p className="text-[10px] font-bold text-muted">{t("ACADEMIC YEAR")}</p>
                  <p className="mt-2 text-[15px] font-bold text-ink">{ctx.yearName}</p>
                  <p className="mt-2 text-[11px] text-muted">{ctx.campus}</p>
                </>
              ) : (
                <p className="text-[11px] font-bold text-ink">{t("All tenants")}</p>
              )}
            </div>
          </div>
          <div className="workspace-sidebar-user" title={`${user.name}, ${t(cfg.label)}`}>
            <Avatar name={user.name} size={34} />
            <span className="workspace-sidebar-user-copy">
              <span className="block truncate text-[12px] font-bold text-ink">{user.name}</span>
              <span className="block truncate text-[10px] text-muted">{t(cfg.label)}</span>
            </span>
          </div>
          <div className="workspace-sidebar-actions">
            <Link
              href="/inbox"
              className="workspace-sidebar-action"
              aria-label={`${t("Inbox")}${unread.messages ? ` (${unread.messages})` : ""}`}
              title={`${t("Inbox")}${unread.messages ? ` (${unread.messages})` : ""}`}
            >
              <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 5h16v14H4zM4 13h4l2 3h4l2-3h4" />
              </svg>
              <span className="sidebar-label">Inbox{unread.messages ? ` (${unread.messages})` : ""}</span>
            </Link>
            <Link
              href="/sign-out"
              prefetch={false}
              className="workspace-sidebar-action"
              aria-label={t("Sign out")}
              title={t("Sign out")}
            >
              <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10 4H5v16h5M14 8l4 4-4 4M8 12h10" />
              </svg>
              <span className="sidebar-label">{t("Sign out")}</span>
            </Link>
          </div>
          </>
        }
      >
          {lapsed && (
            <p role="status" className="no-print mb-4 rounded-12 bg-amber-soft px-4 py-3 text-[12px] font-bold text-[#8a5a12]">
              {lapsedText}{" "}
              {user.role === "school_admin" ? <Link href="/admin/billing/expired" className="underline">Review renewal</Link> : "Please contact your school administrator."}
            </p>
          )}
          {children}
      </WorkspaceFrame>
    </>
  );
}
