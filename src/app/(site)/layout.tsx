import Link from "next/link";
import { ButtonLink } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { roleConfig } from "@/lib/roles";

const NAV = [["Features", "/features"], ["Pricing", "/pricing"], ["About", "/about"], ["Help", "/help"], ["Contact", "/contact"]];

export default async function SiteLayout({ children }: LayoutProps<"/">) {
  const user = await getUser();
  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:rounded-12 focus:bg-paper focus:p-3">Skip to content</a>
      <header className="border-b border-line bg-paper">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-4 px-5 py-4">
          <Link href="/" className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-full bg-brand text-[14px] font-bold text-paper">SP</span><span className="text-[20px] font-bold text-ink">School Pay</span></Link>
          <nav aria-label="Main" className="flex flex-wrap items-center gap-5 text-[13px] font-bold text-ink">
            {NAV.map(([l, h]) => <Link key={h} href={h} className="hover:text-brand">{l}</Link>)}
          </nav>
          <div className="flex gap-2">
            {user ? <ButtonLink href={roleConfig[user.role].home}>Open workspace</ButtonLink> : <><ButtonLink href="/login" variant="secondary">Sign in</ButtonLink><ButtonLink href="/demo">Book a demo</ButtonLink></>}
          </div>
        </div>
      </header>
      <main id="main" className="flex-1">{children}</main>
      <footer className="border-t border-line bg-paper">
        <div className="mx-auto grid max-w-[1180px] gap-8 px-5 py-10 text-[13px] md:grid-cols-4">
          <div><p className="text-[16px] font-bold text-ink">School Pay</p><p className="mt-2 text-muted">Admissions, fees and family portal for schools in Pakistan.</p></div>
          <div><p className="font-bold text-ink">Product</p><ul className="mt-2 space-y-1 text-muted"><li><Link href="/features">Features</Link></li><li><Link href="/pricing">Pricing</Link></li><li><Link href="/register">Register your school</Link></li></ul></div>
          <div><p className="font-bold text-ink">Company</p><ul className="mt-2 space-y-1 text-muted"><li><Link href="/about">About</Link></li><li><Link href="/contact">Contact</Link></li><li><Link href="/help">Help centre</Link></li></ul></div>
          <div><p className="font-bold text-ink">Legal</p><ul className="mt-2 space-y-1 text-muted"><li><Link href="/privacy">Privacy</Link></li><li><Link href="/terms">Terms</Link></li><li><Link href="/check">Verify a document</Link></li></ul></div>
        </div>
        <p className="border-t border-line py-4 text-center text-[11px] text-muted">© {new Date().getFullYear()} School Pay · Developed by Muhammad Zain Khan</p>
      </footer>
    </div>
  );
}
