import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RecoveryHelp } from "@/components/features/recovery-help";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Notice } from "@/components/ui/form";
import { helpResetPassword } from "@/lib/actions/recovery";
import { requireSchoolUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { familyText } from "@/lib/family-language";
import { resolveChild } from "@/lib/queries/family";

export const metadata: Metadata = { title: "Help reset password · School Pay" };

export default async function HelpResetPage({ searchParams }: PageProps<"/parent/child/password">) {
  const user = await requireSchoolUser(["parent"]);
  const { t } = familyText(user.locale);
  const asked = (await searchParams).child, { child } = await resolveChild(user, asked);
  // Other family pages fall back to the first child. A password link must never be about another child than the one asked for.
  if (asked !== undefined && String(child.id) !== asked) redirect("/parent/child");
  const [s] = await sql<{ allowed: boolean; permitted: boolean; status: string | null; uid: string }[]>`
    select s.guardian_recovery as permitted, u.status, l.uid, coalesce(recovery_allowed('guardian', ${user.id}, s.user_id), false) as allowed
    from students s join learners l on l.id = s.learner_id left join users u on u.id = s.user_id where s.id = ${child.id}`;
  return (
    <>
      <PageHeader title={t("Help reset password")} subtitle={child.full_name} actions={<ButtonLink size="sm" variant="secondary" href={`/parent/child?child=${child.id}`}>{t("Back to child overview")}</ButtonLink>} />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="p-6">
          <CardHeader title={t("New password for {name}", { name: child.full_name })} subtitle={`${t("SchoolPay ID")}: ${s.uid}`} />
          <div className="mt-4">
            {!s.status || !["active", "locked"].includes(s.status) ? <Notice tone="amber">{t("This child has no active login yet. Ask the school office for an activation link.")}</Notice>
              : !s.permitted ? <Notice tone="amber">{t("The school office handles password help for this child. Please contact them.")}</Notice>
              : !user.canRecover ? <div className="flex flex-col gap-4"><Notice tone="amber">{t("First verify your own personal email. It shows the school that this account is really yours.")}</Notice><div><ButtonLink href="/account#email">{t("Verify my email")}</ButtonLink></div></div>
              : !s.allowed ? <Notice tone="amber">{t("You can’t reset this password. Ask the school office for help.")}</Notice>
              : <RecoveryHelp action={helpResetPassword.bind(null, child.id)} text={{
                password: t("Your own password"), button: t("Make a password link"), working: t("Making the link…"), again: t("Make a new link"), qr: t("QR code of the password link"),
                ready: t("The link is ready. It works once, for 15 minutes."), scan: t("Let your child scan this code with their phone and choose a new password themselves."), orOpen: t("Or open this link on your child’s device:"),
              }} />}
          </div>
        </Card>
        <Card className="p-6">
          <CardHeader title={t("How it works")} />
          <ol className="mt-4 flex list-decimal flex-col gap-2 ps-5 text-[13px] text-muted">
            <li>{t("You confirm with your own password.")}</li>
            <li>{t("Your child opens the link and chooses a password. You don’t need to know it.")}</li>
            <li>{t("Your child is signed out on every device and signs in with the new password.")}</li>
            <li>{t("You both get a notification, and the school can see that you helped.")}</li>
          </ol>
        </Card>
      </div>
    </>
  );
}
