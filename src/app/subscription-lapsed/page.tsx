import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { roleConfig } from "@/lib/roles";

export const metadata: Metadata = { title: "Read-only workspace · School Pay" };

/** Shown when a change is attempted while the school's subscription is past its grace period. */
export default async function SubscriptionLapsedPage() {
  const user = await getUser();
  const admin = user?.role === "school_admin";
  return (
    <main id="main" className="flex min-h-screen items-center justify-center px-4">
      <div className="max-w-[480px] rounded-16 border border-line bg-paper p-8 text-center shadow-card">
        <p className="text-[11px] font-bold text-brand">READ-ONLY</p>
        <h1 className="mt-2 text-[24px] font-bold text-ink">Changes are paused</h1>
        <p className="mt-2 text-[12px] text-muted">
          Your school’s SchoolPay subscription has expired. Nothing has been deleted: every record can still be viewed, printed and exported.
          {admin ? " Renew the subscription to make changes again." : " Please ask your school administrator to renew the subscription."}
        </p>
        <div className="mt-6 flex justify-center gap-3">
          {admin && <ButtonLink href="/admin/billing">Renew subscription</ButtonLink>}
          <ButtonLink href={user ? roleConfig[user.role].home : "/login"} variant="secondary">Back to my workspace</ButtonLink>
        </div>
      </div>
    </main>
  );
}
