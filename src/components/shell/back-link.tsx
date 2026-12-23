"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

/** Pages whose parent path has no page of its own: where "Back" goes instead (null = previous page, else home). */
const PARENTS: [RegExp, string | null][] = [
  [/^\/admin\/academics\/sections\/[^/]+$/, "/admin/academics"],
  [/^\/parent\/fees\/pay\/[^/]+$/, "/parent/fees"],
  [/^\/student\/fees\/pay\/[^/]+$/, "/student/fees"],
  [/^\/transport\/vehicles\/[^/]+\/tracker$/, "/transport/vehicles"],
  [/^\/(documents|invoices|payslips|receipts|reports)\/[^/]+$/, null],
  [/^\/report-cards\/[^/]+\/[^/]+$/, null],
];

/** "Back" link (in the person's language) to the section this page belongs to, shown on every page except the workspace home. */
export function BackLink({ home, links, texts }: { home: string; links: { href: string; label: string }[]; texts: { back: string; to: string } }) {
  const pathname = usePathname();
  const router = useRouter();
  if (pathname === home) return null;
  const known = new Set(links.map((l) => l.href));
  const special = PARENTS.find(([rx]) => rx.test(pathname));
  let target: string;
  if (special) target = special[1] ?? home;
  else {
    const segs = pathname.split("/").filter(Boolean);
    segs.pop();
    target = segs.length ? `/${segs.join("/")}` : home;
    // A page reached straight from the sidebar goes back to the workspace home.
    if (known.has(pathname) && !known.has(target)) target = home;
  }
  const last = target.split("/").pop() ?? "";
  const label = links.find((l) => l.href === target)?.label ?? (/^[a-z-]+$/.test(last) ? last.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) : null);
  const useHistory = special && special[1] === null;
  return (
    <Link
      href={target}
      onClick={(e) => {
        if (useHistory && window.history.length > 1 && document.referrer.startsWith(window.location.origin)) {
          e.preventDefault();
          router.back();
        }
      }}
      className="press mb-2 inline-flex items-center gap-1 rounded-8 text-[12px] font-bold text-brand hover:underline"
    >
      <svg aria-hidden className="rtl:rotate-180" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
      {useHistory || !label ? texts.back : texts.to.replace("{page}", label)}
    </Link>
  );
}
