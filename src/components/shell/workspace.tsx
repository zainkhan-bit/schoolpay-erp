import Link from "next/link";
import type { ReactNode } from "react";
import { getUser, requireUser } from "@/lib/auth";
import { getSchoolContext, getUnreadCounts } from "@/lib/queries/context";
import { translateNav } from "@/lib/i18n";
import { roleConfig, type Role } from "@/lib/roles";
import { redirect } from "next/navigation";
import { CommandPalette } from "./command-palette";
import { ConnectionBanner } from "./connection-banner";
import { Sidebar } from "./sidebar";

/** Authenticated app frame: role navigation + main column. */
export async function Workspace({ roles, children }: { roles: Role[]; children: ReactNode }) {
  await requireUser(roles);
  const user = (await getUser())!;
  if (process.env.MAINTENANCE_MODE === "1" && user.role !== "super_admin") redirect("/maintenance");
  const cfg = roleConfig[user.role];
  const [ctx, unread] = await Promise.all([getSchoolContext(user.schoolId), getUnreadCounts(user.id)]);
  const lapsed = user.subscription && ["expired", "past_due", "cancelled"].includes(user.subscription);
  const locale = user.locale === "ur" ? "ur" : "en";
  const nav = translateNav(cfg.nav, locale);

  return (
    <>
    <ConnectionBanner />
    <CommandPalette groups={nav} home={cfg.home} searchable={user.role !== "parent" && user.role !== "student"} />
    <div lang={locale} dir={locale === "ur" ? "rtl" : "ltr"} className="app-shell flex min-h-screen flex-col md:flex-row">
      <Sidebar
        brandSubtitle={user.schoolName ?? "Platform"}
        groups={nav}
        home={cfg.home}
        footer={
          <div className="rounded-16 bg-canvas p-[14px]">
            {ctx ? (
              <>
                <p className="text-[10px] font-bold text-muted">ACADEMIC YEAR</p>
                <p className="mt-2 text-[15px] font-bold text-ink">{ctx.yearName}</p>
                <p className="mt-2 text-[11px] text-muted">{ctx.campus}</p>
              </>
            ) : (
              <p className="text-[11px] font-bold text-ink">All tenants</p>
            )}
            <p className="mt-3 text-[11px] font-bold text-brand">{cfg.label}</p>
            <div className="mt-3 flex gap-3 text-[11px] font-bold">
              <Link href="/inbox" className="text-ink hover:text-brand">
                Inbox{unread.messages ? ` (${unread.messages})` : ""}
              </Link>
              <Link href="/sign-out" prefetch={false} className="text-muted hover:text-brand">
                Sign out
              </Link>
            </div>
          </div>
        }
      />
      <main id="main" className="min-w-0 flex-1 px-4 py-[30px] md:px-8">
        <div className="app-content mx-auto max-w-[1152px]">
          {lapsed && (
            <p role="status" className="no-print mb-4 rounded-12 bg-amber-soft px-4 py-3 text-[12px] font-bold text-[#8a5a12]">
              Your school’s subscription is {user.subscription?.replace("_", " ")}. Some features may be limited.{" "}
              {user.role === "school_admin" ? <Link href="/admin/billing/expired" className="underline">Review renewal</Link> : "Please contact your school administrator."}
            </p>
          )}
          {children}
        </div>
      </main>
    </div>
    </>
  );
}
