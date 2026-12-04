import type { Metadata } from "next";
import { AuthShell } from "@/components/shell/auth-shell";
import { ForgotForm } from "./forgot-form";

export const metadata: Metadata = { title: "Forgot password · School Pay" };

export default function ForgotPasswordPage() {
  return (
    <AuthShell
      title="Forgot password"
      subtitle="Request a secure password reset"
      active="/forgot-password"
      checklist={["We will send a reset link if the account exists", "Link expires in 30 minutes"]}
    >
      <ForgotForm />
    </AuthShell>
  );
}
