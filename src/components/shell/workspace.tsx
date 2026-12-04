import Link from "next/link";
import type { ReactNode } from "react";
import { getUser, requireUser } from "@/lib/auth";
import { getSchoolContext, getUnreadCounts } from "@/lib/queries/context";
import { roleConfig, type Role } from "@/lib/roles";
import { Sidebar } from "./sidebar";

/** Authenticated app frame: role navigation + main column. */
export async function Workspace({ roles, children }: { roles: Role[]; children: ReactNode }) {
  await requireUser(roles);
  const user = (await getUser())!;
  const cfg = roleConfig[user.role];
  const [ctx, unread] = await Promise.all([getSchoolContext(user.schoolId), getUnreadCounts(user.id)]);

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <Sidebar
        brandSubtitle={user.schoolName ?? "Platform"}
        groups={cfg.nav}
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
              <Link href="/logout" prefetch={false} className="text-muted hover:text-brand">
                Sign out
              </Link>
            </div>
          </div>
        }
      />
      <main id="main" className="min-w-0 flex-1 px-4 py-[30px] md:px-8">
        <div className="mx-auto max-w-[1152px]">{children}</div>
      </main>
    </div>
  );
}
