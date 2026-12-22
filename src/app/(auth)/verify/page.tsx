import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/shell/auth-shell";
import { Notice } from "@/components/ui/form";
import { asAuth, sql } from "@/lib/db";
import { DEMO_COOKIE, pendingChallenge } from "@/lib/mfa";
import { maskEmail } from "@/lib/totp";
import { VerifyForm, type Method } from "./verify-form";

export const metadata: Metadata = { title: "Verification · School Pay" };

export default async function VerifyPage({ searchParams }: PageProps<"/verify">) {
  const ch = await pendingChallenge();
  if (!ch) redirect("/login?expired=1");
  const sp = await searchParams;
  const [u] = await asAuth(() => sql<{ email: string; has_app: boolean; backups: number }[]>`
    select email, totp_enabled_at is not null as has_app,
      (select count(*) from backup_codes b where b.user_id = users.id and b.used_at is null)::int as backups
    from users where id = ${ch.userId}`);
  const asked = typeof sp.method === "string" ? sp.method : "";
  const method: Method = asked === "backup" && u.backups > 0 ? "backup" : asked === "email" || !u.has_app ? "email" : "app";
  const demoCode = method === "email" ? (await cookies()).get(DEMO_COOKIE)?.value : undefined;
  const titles: Record<Method, string> = {
    app: "Open your authenticator app and enter the 6-digit code for School Pay",
    email: `We sent a 6-digit code to ${maskEmail(u.email)}. It expires in 10 minutes.`,
    backup: "Enter one of the backup codes you saved when you set up two-step verification",
  };
  return (
    <AuthShell
      title="Verification & MFA"
      subtitle="Confirm your identity before continuing"
      active="/login"
      checklist={["Enter the code from your app or email", "Codes expire after 10 minutes", "Lost your phone? Use a backup code"]}
    >
      <p className="mb-4 text-[13px] text-muted">{titles[method]}</p>
      {sp.wait && <div className="mb-4"><Notice tone="amber">A code was sent a moment ago. Use that one, or ask for a new code in a minute.</Notice></div>}
      {demoCode && (
        <div className="mb-4">
          <Notice tone="blue">Demo mode: email is not connected, so your code is {demoCode}.</Notice>
        </div>
      )}
      <VerifyForm key={method} method={method} hasApp={u.has_app} hasBackups={u.backups > 0} />
    </AuthShell>
  );
}
