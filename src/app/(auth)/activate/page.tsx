import type { Metadata } from "next";
import { AuthShell } from "@/components/shell/auth-shell";
import { Notice } from "@/components/ui/form";
import { checkToken } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ActivateForm } from "./activate-form";

export const metadata: Metadata = { title: "Activate your account · School Pay" };

export default async function ActivatePage({ searchParams }: PageProps<"/activate">) {
  const sp = await searchParams;
  const token = String(sp.token ?? "");
  const res = token ? await checkToken("activate", token) : ({ ok: false } as const);
  const [u] = res.ok
    ? await sql<{ name: string; status: string; school: string | null; address: string | null; uid: string | null }[]>`
        select u.name, u.status, s.name as school,
          (select value from user_identities i where i.user_id = u.id and i.status = 'active' order by id limit 1) as address,
          (select l.uid from students st join learners l on l.id = st.learner_id where st.user_id = u.id order by st.id desc limit 1) as uid
        from users u left join schools s on s.id = u.school_id where u.id = ${res.userId}`
    : [];
  const usable = res.ok && u?.status === "invited";
  return (
    <AuthShell
      title="Activate your account"
      subtitle={usable ? `${u.name}${u.school ? ` · ${u.school}` : ""}` : "Your activation link"}
      active="/login"
      checklist={["Choose your own password", "Sign in with your school email or student ID", "Links work once and expire after 14 days"]}
    >
      {usable ? (
        <div className="flex flex-col gap-4">
          <dl className="grid gap-1 rounded-xl border border-line bg-surface p-3 text-[12px]">
            {u.uid && (<div className="flex justify-between gap-3"><dt className="text-muted">Student ID</dt><dd className="font-mono font-semibold text-ink">{u.uid}</dd></div>)}
            {u.address && (<div className="flex justify-between gap-3"><dt className="text-muted">School email</dt><dd className="break-all font-mono font-semibold text-ink">{u.address}</dd></div>)}
          </dl>
          <ActivateForm token={token} />
        </div>
      ) : (
        <Notice tone="coral">
          {sp.expired ? "That activation link has already been used or has expired." : "This activation link is not valid."} Ask your school office for a new one, or{" "}
          <a className="font-semibold underline" href="/login">sign in</a> if your account is already active.
        </Notice>
      )}
    </AuthShell>
  );
}
