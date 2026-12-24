import { AuthShell } from "@/components/shell/auth-shell";
import { RecoveryOptions } from "@/components/features/recovery-options";
import { ButtonLink } from "@/components/ui/button";

export default function AccountLockedPage() {
  return (
    <AuthShell title="Account temporarily locked" subtitle="Too many unsuccessful attempts." active="/login">
      <p className="text-[13px] text-ink">Wait 15 minutes and try again, or use account recovery to choose a new password. That unlocks the account as well.</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <ButtonLink href="/forgot-password">Recover account</ButtonLink>
        <ButtonLink href="/contact" variant="secondary">Contact support</ButtonLink>
      </div>
      <RecoveryOptions />
    </AuthShell>
  );
}
