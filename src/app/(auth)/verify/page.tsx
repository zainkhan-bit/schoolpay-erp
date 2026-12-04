import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/shell/auth-shell";
import { Notice } from "@/components/ui/form";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Verification · School Pay" };

export default async function VerifyPage() {
  const jar = await cookies();
  if (!jar.get("sp_mfa")) redirect("/login?expired=1");
  const demoCode = jar.get("sp_mfa_demo")?.value;
  return (
    <AuthShell
      title="Verification & MFA"
      subtitle="Confirm your identity before continuing"
      active="/login"
      checklist={["Enter the code we sent", "Resend if it expires (10 minutes)", "Contact your administrator if you lost access"]}
    >
      {demoCode && (
        <div className="mb-4">
          <Notice tone="blue">Demo mode: SMS is not connected, so your code is {demoCode}.</Notice>
        </div>
      )}
      <VerifyForm />
    </AuthShell>
  );
}
