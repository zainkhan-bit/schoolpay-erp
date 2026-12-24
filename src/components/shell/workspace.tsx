import Link from "next/link";
import type { ReactNode } from "react";
import { getUser, requireUser } from "@/lib/auth";
import { getSetting } from "@/lib/settings";
import { translateNav, workspaceDirection } from "@/lib/i18n";
import { roleConfig, type Role } from "@/lib/roles";
import { redirect } from "next/navigation";
import { CommandPalette } from "./command-palette";
import { cookies } from "next/headers";
import { EmailReminder } from "./email-reminder";
import { ConnectionBanner } from "./connection-banner";
import { WorkspaceFrame } from "./workspace-frame";

/** Authenticated app frame: role navigation + main column. */
export async function Workspace({ roles, children }: { roles: Role[]; children: ReactNode }) {
  await requireUser(roles);
  const user = (await getUser())!;
  if (process.env.MAINTENANCE_MODE === "1" && user.role !== "super_admin") redirect("/maintenance");
  const cfg = roleConfig[user.role];
  const localization = user.schoolId ? await getSetting(user.schoolId, "localization") : null;
  const lapsed = ["expired", "past_due", "grace", "suspended"].includes(user.subscriptionState);
  const lapsedText = user.readOnly
    ? "Your school’s subscription has expired, so the workspace is read-only. All data is kept and can be viewed and exported."
    : user.subscriptionState === "grace"
      ? "Your school’s subscription period has ended. You are in the grace period; renew to avoid read-only mode."
      : "Your school’s subscription has an unpaid invoice.";
  const locale = user.locale === "ur" ? "ur" : "en";
  const direction = workspaceDirection(locale, localization?.direction ?? "auto", localization?.rtlForUrdu);
  const later = (await cookies()).get("sp_email_later")?.value === String(user.id);
  const nav = translateNav(cfg.nav, locale);

  return (
    <>
    <ConnectionBanner />
    <CommandPalette locale={locale} direction={direction} groups={nav} home={cfg.home} searchable={user.role !== "parent" && user.role !== "student"} />
    <WorkspaceFrame
        brandSubtitle={user.schoolName ?? "Platform"}
        groups={nav}
        home={cfg.home}
        locale={locale}
        direction={direction}
      >
          {lapsed && (
            <p role="status" className="no-print mb-4 rounded-12 bg-amber-soft px-4 py-3 text-[12px] font-bold text-[#8a5a12]">
              {lapsedText}{" "}
              {user.role === "school_admin" ? <Link href="/admin/billing/expired" className="underline">Review renewal</Link> : "Please contact your school administrator."}
            </p>
          )}
          {!user.canRecover && !later && <EmailReminder home={cfg.home} locale={locale} />}
          {children}
      </WorkspaceFrame>
    </>
  );
}
