import { Notice, Input } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { officeRecovery } from "@/lib/actions/recovery";
import { keptLink } from "@/lib/flash-link";

const ERR: Record<string, string> = {
  reason: "Give a reason of at least 5 characters. It is kept in the audit log.",
  not_allowed: "A password link can’t be made for this account. It has to be active.",
  limit: "Six links were made for this account in the last hour. Try again later.",
};
/** What came of the last request on this page. The link is shown to the person who made it, for five minutes. */
export async function RecoveryResult({ back, sp, name }: { back: string; sp: Record<string, string | string[] | undefined>; name?: string }) {
  if (typeof sp.recovery_error === "string") return <Notice tone="coral">{ERR[sp.recovery_error] ?? "That didn’t work."}</Notice>;
  if (!sp.recovery) return null;
  const link = await keptLink(`recover-${back}`);
  if (!link) return <Notice tone="amber">The link is no longer shown. Make a new one if it is still needed.</Notice>;
  return (
    <Notice>
      New password link{name ? ` for ${name}` : ""}. It works once, for 24 hours. Check who you are talking to, then give it to the account’s owner only. They choose the password themselves:{" "}
      <a className="break-all font-mono font-semibold underline" href={link} data-testid="recovery-link">{link}</a>
    </Notice>
  );
}

/** Staff can open a way back in, but never see or choose the password. */
export function RecoveryForm({ userId, name, back }: { userId: number; name: string; back: string }) {
  return (
    <form action={officeRecovery.bind(null, userId)} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="back" value={back} />
      <Input name="reason" aria-label={`Reason for a new password link for ${name}`} placeholder="Reason, e.g. forgot password" className="h-8 w-44 text-[12px]" required minLength={5} />
      <SubmitButton size="sm" variant="secondary" pendingText="Making…">New password link</SubmitButton>
    </form>
  );
}
