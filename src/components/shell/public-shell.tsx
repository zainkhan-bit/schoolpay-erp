import Link from "next/link";
import type { ReactNode } from "react";

const nav = [
  { label: "Features", href: "/features" },
  { label: "Pricing", href: "/pricing" },
  { label: "About", href: "/about" },
  { label: "Admissions", href: "/apply" },
  { label: "Verify a certificate", href: "/check" },
  { label: "Help", href: "/help" },
];

/** Marketing / public frame: brand header, page body, footer. */
export function PublicShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <header className="border-b border-line bg-paper">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-6 py-4">
          <Link href="/" className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-full bg-brand text-[14px] font-bold text-paper">SP</span>
            <span className="text-[20px] font-bold text-ink">School Pay</span>
          </Link>
          <nav aria-label="Main" className="order-3 w-full md:order-none md:w-auto">
            <ul className="flex flex-wrap gap-x-5 gap-y-2 text-[13px] font-bold text-muted">
              {nav.map((n) => <li key={n.href}><Link href={n.href} className="hover:text-brand">{n.label}</Link></li>)}
            </ul>
          </nav>
          <div className="flex gap-2">
            <Link href="/login" className="inline-flex h-10 items-center rounded-12 border border-line px-4 text-[12px] font-bold text-ink hover:bg-canvas">Sign in</Link>
            <Link href="/demo" className="inline-flex h-10 items-center rounded-12 bg-brand px-4 text-[12px] font-bold text-paper hover:bg-brand-dark">Book a demo</Link>
          </div>
        </div>
      </header>
      <main id="main" className="flex-1">{children}</main>
      <footer className="border-t border-line bg-brand-dark text-mint/80">
        <div className="mx-auto grid max-w-[1200px] gap-8 px-6 py-10 text-[12px] sm:grid-cols-2 lg:grid-cols-4">
          <div><p className="text-[16px] font-bold text-paper">School Pay</p><p className="mt-2">Admissions, fees, attendance and family portal for schools in Pakistan.</p></div>
          <div><p className="font-bold text-paper">Product</p><ul className="mt-2 space-y-1"><li><Link href="/features">Features</Link></li><li><Link href="/pricing">Pricing</Link></li><li><Link href="/demo">Book a demo</Link></li></ul></div>
          <div><p className="font-bold text-paper">Company</p><ul className="mt-2 space-y-1"><li><Link href="/about">About</Link></li><li><Link href="/contact">Contact</Link></li><li><Link href="/help">Help centre</Link></li><li><Link href="/faq">FAQ</Link></li></ul></div>
          <div><p className="font-bold text-paper">Legal</p><ul className="mt-2 space-y-1"><li><Link href="/privacy">Privacy policy</Link></li><li><Link href="/terms">Terms of service</Link></li><li><Link href="/check">Verify a certificate</Link></li></ul></div>
        </div>
        <p className="border-t border-white/10 py-4 text-center text-[11px]">© {new Date().getFullYear()} School Pay. All rights reserved. · Developed by Muhammad Zain Khan</p>
      </footer>
    </div>
  );
}
