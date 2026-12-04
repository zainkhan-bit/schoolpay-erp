import Link from "next/link";
import { ButtonLink } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main id="main" className="flex min-h-screen items-center justify-center px-4">
      <div className="max-w-[440px] rounded-16 border border-line bg-paper p-8 text-center shadow-card">
        <p className="text-[11px] font-bold text-brand">ERROR 404</p>
        <h1 className="mt-2 text-[26px] font-bold text-ink">We couldn’t find that page</h1>
        <p className="mt-2 text-[12px] text-muted">The link may be old, or the record may have been archived or belong to another account.</p>
        <div className="mt-6 flex justify-center gap-3"><ButtonLink href="/">Go home</ButtonLink><ButtonLink href="/help" variant="secondary">Help centre</ButtonLink></div>
        <p className="mt-4 text-[11px] text-muted">Signed in? <Link href="/login" className="font-bold text-brand">Open your workspace</Link></p>
      </div>
    </main>
  );
}
