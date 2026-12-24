import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/shell/auth-shell";
import { openLink } from "@/lib/recovery";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Reset password · School Pay", referrer: "no-referrer" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const token = String((await searchParams).token ?? "");
  if (!(await openLink("reset", token))) redirect("/reset-password/expired");
  return (
    <AuthShell
      title="Reset password"
      subtitle="Choose a new password for your account"
      active="/forgot-password"
      checklist={["Use 10 or more characters", "Mix letters and numbers", "You will be signed out on other devices"]}
    >
      <ResetForm token={token} />
    </AuthShell>
  );
}
