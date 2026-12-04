import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/shell/auth-shell";
import { checkToken } from "@/lib/auth";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Reset password · School Pay" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const token = String((await searchParams).token ?? "");
  const res = token ? await checkToken("reset", token) : ({ ok: false } as const);
  if (!res.ok) redirect("/reset-password/expired");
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
