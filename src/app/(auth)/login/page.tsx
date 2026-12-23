import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/shell/auth-shell";
import { Notice } from "@/components/ui/form";
import { getUser } from "@/lib/auth";
import { asPublic, sql } from "@/lib/db";
import { roleConfig } from "@/lib/roles";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · School Pay" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const user = await getUser();
  if (user) redirect(roleConfig[user.role].home);
  const error = sp.error as string | undefined;
  const slug = typeof sp.school === "string" ? sp.school : null;
  const [school] = slug ? await asPublic(() => sql<{ name: string; city: string }[]>`select name, city from schools where slug = ${slug} and status <> 'suspended'`) : [];

  return (
    <AuthShell title="Sign in" subtitle="Use the email and password your school gave you." active="/login">
      <div className="mb-5 flex flex-col gap-3">
        {school && <Notice tone="blue">Signing in to {school.name}, {school.city}. <Link href="/find-school" className="underline">Not your school?</Link></Notice>}
        {error === "invalid" && (
          <Notice tone="coral">
            Check your sign-in details. We could not sign you in with those details.
            {" "}After 5 wrong tries the account is locked for 15 minutes.
          </Notice>
        )}
        {error === "too_many" && <Notice tone="coral">Too many sign-in attempts from this network. Wait 15 minutes and try again.</Notice>}
        {error === "suspended" && <Notice tone="coral">This school&apos;s workspace is suspended. Contact School Pay support.</Notice>}
        {error === "mfa_attempts" && <Notice tone="coral">Too many incorrect codes. Sign in again to get a new code.</Notice>}
        {sp.expired && <Notice tone="amber">Your session has expired. Sign in again to continue.</Notice>}
        {sp.signedout && <Notice>You have signed out.</Notice>}
        {sp.reset && <Notice>Your password has been changed. Sign in with the new password.</Notice>}
        {sp.activated && <Notice>Your account is active. Sign in with your school email or student ID and your new password.</Notice>}
      </div>
      <LoginForm next={sp.next as string | undefined} showDemo={showDemoAccounts()} />
      <div className="mt-6 flex flex-wrap justify-between gap-2 text-[12px] font-bold">
        <Link href="/forgot-password" className="text-brand hover:underline">Forgot password?</Link>
        <Link href="/find-school" className="text-brand hover:underline">Find your school</Link>
        <Link href="/register" className="text-brand hover:underline">Register a new school</Link>
      </div>
      <p className="mt-4 text-center text-[11px] text-muted">
        By signing in you agree to the <Link href="/terms" className="font-bold text-brand hover:underline">terms of service</Link> and{" "}
        <Link href="/privacy" className="font-bold text-brand hover:underline">privacy policy</Link>.
      </p>
    </AuthShell>
  );
}

/** The demo sign-in buttons are off in production unless SHOW_DEMO_ACCOUNTS=true (for a separate demo deployment). */
function showDemoAccounts() {
  const v = process.env.SHOW_DEMO_ACCOUNTS;
  return v ? v === "true" : process.env.NODE_ENV !== "production";
}
