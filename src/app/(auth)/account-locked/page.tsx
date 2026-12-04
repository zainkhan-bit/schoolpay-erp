import { AuthShell } from "@/components/shell/auth-shell";
import { ButtonLink } from "@/components/ui/button";

export default function AccountLockedPage() {
  return (
    <AuthShell title="Account temporarily locked" subtitle="Too many unsuccessful attempts." active="/login">
      <p className="text-[13px] text-ink">Contact your school administrator or use account recovery to reset your password and unlock the account.</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <ButtonLink href="/forgot-password">Recover account</ButtonLink>
        <ButtonLink href="/contact" variant="secondary">Contact support</ButtonLink>
      </div>
    </AuthShell>
  );
}
