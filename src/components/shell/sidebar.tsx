"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type NavItem = { label: string; href: string };

/** School-admin navigation (Figma "Navigation", screens 07–11). */
const schoolAdminNav: NavItem[] = [
  { label: "Overview", href: "/overview" },
  { label: "Students", href: "/students" },
  { label: "Admissions", href: "/admissions" },
  { label: "Academics", href: "/academics" },
  { label: "Attendance", href: "/attendance" },
  { label: "Fees & accounts", href: "/fees" },
  { label: "Staff & payroll", href: "/staff" },
  { label: "Exams & results", href: "/exams" },
  { label: "Documents", href: "/documents" },
  { label: "Reports", href: "/reports" },
];

export function Sidebar({ schoolName }: { schoolName: string }) {
  const pathname = usePathname();

  return (
    <aside className="w-full shrink-0 bg-paper px-6 pt-[26px] pb-6 md:sticky md:top-0 md:h-screen md:w-[224px]">
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-full bg-brand text-[14px] font-bold text-paper">
          SP
        </span>
        <div>
          <p className="text-[22px] leading-[26px] font-bold text-ink">School Pay</p>
          <p className="text-[12px] text-muted">{schoolName}</p>
        </div>
      </div>

      <p className="mt-[30px] text-[10px] font-bold text-muted">MAIN WORKSPACE</p>
      <nav aria-label="Main" className="mt-[10px]">
        <ul className="flex flex-col gap-[6px]">
          {schoolAdminNav.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex h-10 items-center gap-[6px] rounded-12 px-3 text-[13px] text-ink transition-colors ${
                    active ? "bg-mint font-bold" : "hover:bg-canvas"
                  }`}
                >
                  <span
                    aria-hidden
                    className={`size-2 rounded-full ${active ? "bg-brand" : "bg-line"}`}
                  />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}
