"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import type { NavGroup } from "@/lib/roles";
import { PaletteTrigger } from "./command-palette";

type Props = {
  brandSubtitle: string;
  groups: NavGroup[];
  /** Root path of the workspace; only matched exactly so it isn't always active. */
  home: string;
  footer: React.ReactNode;
};

export function Sidebar({ brandSubtitle, groups, home, footer }: Props) {
  const pathname = usePathname();
  // menu state is tied to the path it was opened on, so navigating closes it
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (fn: (o: boolean) => boolean) => setOpenOn(fn(open) ? pathname : null);

  const isActive = (href: string) =>
    href === home ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <aside className="shrink-0 bg-paper md:sticky md:top-0 md:h-screen md:w-[224px] md:overflow-y-auto">
      <div className="flex items-center justify-between gap-3 px-6 pt-[26px] pb-4 md:pb-0">
        <Link href={home} className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-brand text-[14px] font-bold text-paper">
            SP
          </span>
          <span>
            <span className="block text-[22px] leading-[26px] font-bold text-ink">School Pay</span>
            <span className="block text-[12px] text-muted">{brandSubtitle}</span>
          </span>
        </Link>
        <button
          type="button"
          className="rounded-12 border border-line px-3 py-2 text-[12px] font-bold text-ink md:hidden"
          aria-expanded={open}
          aria-controls="primary-nav"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? "Close" : "Menu"}
        </button>
      </div>

      <div
        id="primary-nav"
        className={`${open ? "flex anim-fade-down" : "hidden"} flex-col px-6 pb-6 md:flex md:h-[calc(100vh-92px)] md:overflow-y-auto`}
      >
        <div className="mt-5"><PaletteTrigger /></div>
        {groups.map((g) => (
          <div key={g.heading}>
            <p className="mt-[30px] text-[10px] font-bold text-muted uppercase">{g.heading}</p>
            <nav aria-label={g.heading} className="mt-[10px]">
              <ul className="flex flex-col gap-[6px]">
                {g.items.map((item) => {
                  const active = isActive(item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={`flex h-10 items-center gap-[6px] rounded-12 px-3 text-[13px] text-ink transition-colors ${
                          active ? "bg-mint font-bold" : "hover:bg-canvas"
                        }`}
                      >
                        <span aria-hidden className={`size-2 shrink-0 rounded-full ${active ? "bg-brand" : "bg-line"}`} />
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>
        ))}
        <div className="mt-auto pt-8">
          {footer}
          <p className="mt-4 text-[10px] text-muted">Developed by Muhammad Zain Khan</p>
        </div>
      </div>
    </aside>
  );
}
