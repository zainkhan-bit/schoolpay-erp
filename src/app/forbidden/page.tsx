import { ButtonLink } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { roleConfig } from "@/lib/roles";

export default async function ForbiddenPage() {
  const user = await getUser();
  return (
    <main id="main" className="flex min-h-screen items-center justify-center px-4">
      <div className="max-w-[440px] rounded-16 border border-line bg-paper p-8 text-center shadow-card">
        <p className="text-[11px] font-bold text-brand">ERROR 403</p>
        <h1 className="mt-2 text-[26px] font-bold text-ink">You don&apos;t have access to this page</h1>
        <p className="mt-2 text-[12px] text-muted">Your role does not include this area. Ask your school administrator if you need access.</p>
        <div className="mt-6 flex justify-center gap-3">
          <ButtonLink href={user ? roleConfig[user.role].home : "/login"}>Go to my workspace</ButtonLink>
        </div>
      </div>
    </main>
  );
}
