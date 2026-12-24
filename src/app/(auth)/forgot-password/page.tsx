import type { Metadata } from "next";
import { AuthShell } from "@/components/shell/auth-shell";
import { RecoveryOptions } from "@/components/features/recovery-options";
import { ForgotForm } from "./forgot-form";

export const metadata: Metadata = { title: "Forgot password · School Pay" };

export default function ForgotPasswordPage() {
  return (
    <AuthShell
      title="Forgot password"
      subtitle="Request a secure password reset"
      active="/forgot-password"
      checklist={["The link goes to your verified personal email", "It works once and expires in 30 minutes", "Alert settings make no difference to it"]}
    >
      <ForgotForm />
      <RecoveryOptions />
    </AuthShell>
  );
}
