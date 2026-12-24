import { AuthShell } from "@/components/shell/auth-shell";
import { RecoveryOptions } from "@/components/features/recovery-options";
import { ButtonLink } from "@/components/ui/button";

export default function ResetExpiredPage() {
  return (
    <AuthShell title="Reset link expired" subtitle="This link has expired or was already used." active="/forgot-password">
      <p className="text-[13px] text-ink">For your security, reset links work once and expire after 30 minutes. Request a new one to continue.</p>
      <div className="mt-6 flex gap-3">
        <ButtonLink href="/forgot-password">Request a new link</ButtonLink>
        <ButtonLink href="/login" variant="secondary">Back to sign in</ButtonLink>
      </div>
      <RecoveryOptions />
    </AuthShell>
  );
}
