import type { Metadata } from "next";
import { AuthShell } from "@/components/shell/auth-shell";
import { ButtonLink } from "@/components/ui/button";
import { Notice } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { confirmEmailLink } from "@/lib/actions/personal-email";
import { checkToken, getUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Confirm your email · School Pay", referrer: "no-referrer" };

/** Opened from the link in a mailbox. Outside the workspace, so a signed-out person keeps the link while signing in. */
export default async function ConfirmEmailPage({ searchParams }: PageProps<"/confirm-email">) {
  const user = await getUser();
  const sp = await searchParams, token = typeof sp.token === "string" ? sp.token : "";
  const personal = token ? await checkToken("verify", token) : null;
  const res = personal?.ok ? personal : token ? await checkToken("verify_mailbox", token) : null;
  const mailbox = !personal?.ok, what = mailbox ? "school mailbox" : "personal email";
  return (
    <AuthShell title="Confirm your email" subtitle="Shows that the mailbox belongs to you" active="/login" checklist={["Links work once and expire after 24 hours", "Your current address stays in use until you confirm", "We tell the old address about the change"]}>
      {!res?.ok ? (
        <div className="flex flex-col gap-4">
          <Notice tone="coral">{sp.problem === "taken" ? "This address can’t be used for your account. Choose a different one." : "This link was already used, was replaced by a newer one, or has expired."}</Notice>
          <ButtonLink href={user ? "/account#email" : "/login"} variant="secondary">{user ? "Back to my account" : "Sign in"}</ButtonLink>
        </div>
      ) : !user ? (
        <div className="flex flex-col gap-4 text-[13px] text-ink">
          <p>Sign in to the account that asked for this link, then confirm the address.</p>
          <ButtonLink href={`/login?next=${encodeURIComponent(`/confirm-email?token=${token}`)}`}>Sign in to continue</ButtonLink>
        </div>
      ) : res.userId !== user.id || !res.email ? (
        <div className="flex flex-col gap-4">
          <Notice tone="coral">This link belongs to a different account. Sign out, then open it again with the account that asked for it.</Notice>
          <ButtonLink href="/account" variant="secondary">Back to my account</ButtonLink>
        </div>
      ) : (
        <form action={confirmEmailLink} className="flex flex-col gap-4 text-[13px] text-ink">
          <p>Use <b className="break-all">{res.email}</b> as the {what} of <b>{user.name}</b>?</p>
          <p className="text-[12px] text-muted">{mailbox ? "Alerts can then be sent there. You choose which ones in your alert settings." : "You can then use it to reset a forgotten password. It replaces the personal email you had before."}</p>
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="kind" value={mailbox ? "mailbox" : "personal"} />
          <SubmitButton pendingText="Confirming…">Confirm this address</SubmitButton>
          <ButtonLink href="/account" variant="ghost">Not now</ButtonLink>
        </form>
      )}
    </AuthShell>
  );
}
