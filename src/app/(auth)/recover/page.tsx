import type { Metadata } from "next";
import { AuthShell } from "@/components/shell/auth-shell";
import { ButtonLink } from "@/components/ui/button";
import { Notice } from "@/components/ui/form";
import { asAuth, sql } from "@/lib/db";
import { openLink } from "@/lib/recovery";
import { ResetForm } from "../reset-password/reset-form";

export const metadata: Metadata = { title: "Choose a new password · School Pay", referrer: "no-referrer" };

/** Opened with a link that a guardian or the school made. Nobody is signed in by it, and it changes no session of the person who helps. */
export default async function RecoverPage({ searchParams }: PageProps<"/recover">) {
  const sp = await searchParams, token = typeof sp.token === "string" ? sp.token : "";
  const res = sp.done ? null : await openLink("recover", token);
  const [u] = res ? await asAuth(() => sql<{ name: string; school: string | null; uid: string | null }[]>`
    select u.name, s.name as school, student_uid_of(u.id) as uid from users u left join schools s on s.id = u.school_id where u.id = ${res.userId}`) : [];
  return (
    <AuthShell title="Choose a new password" subtitle={u ? `${u.name}${u.school ? ` · ${u.school}` : ""}` : "Account recovery"} active="/forgot-password"
      checklist={["Choose the password yourself and keep it to yourself", "The link works once", "Every device is signed out afterwards"]}>
      {sp.done ? (
        <div className="flex flex-col gap-4">
          <Notice>The new password is saved. Sign in with the SchoolPay ID or school login and the new password.</Notice>
          <ButtonLink href="/login" variant="secondary">Go to sign in</ButtonLink>
        </div>
      ) : u ? (
        <div className="flex flex-col gap-4">
          <p className="text-[13px] text-ink">This sets a new password for <b>{u.name}</b>{u.uid ? <> (SchoolPay ID <span className="font-mono">{u.uid}</span>)</> : ""}. Only {u.name} should fill this in.</p>
          <ResetForm token={token} kind="recover" />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <Notice tone="coral">This link was already used, has expired or no longer applies. Ask the person who gave it to you for a new one.</Notice>
          <ButtonLink href="/forgot-password" variant="secondary">Other ways to recover</ButtonLink>
        </div>
      )}
    </AuthShell>
  );
}
