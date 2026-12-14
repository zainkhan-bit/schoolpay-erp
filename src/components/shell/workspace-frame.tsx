"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { NavGroup } from "@/lib/roles";
import { SIDEBAR_COLLAPSED_COOKIE } from "@/lib/client-flags";
import { translate } from "@/lib/i18n";
import { Sidebar } from "./sidebar";

type Props = {
  brandSubtitle: string;
  groups: NavGroup[];
  home: string;
  footer: ReactNode;
  initialCollapsed: boolean;
  locale: string;
  direction: "ltr" | "rtl";
  children: ReactNode;
};

export function WorkspaceFrame({
  brandSubtitle,
  groups,
  home,
  footer,
  initialCollapsed,
  locale,
  direction,
  children,
}: Props) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [drawerOn, setDrawerOn] = useState<string | null>(null);
  const drawerOpen = drawerOn === pathname;
  const mobileMenuButton = useRef<HTMLButtonElement>(null);

  const toggleSidebar = () => {
    if (window.matchMedia("(max-width: 1023px)").matches) {
      setDrawerOn(drawerOpen ? null : pathname);
      return;
    }

    const nextCollapsed = !collapsed;
    setCollapsed(nextCollapsed);
    document.cookie = `${SIDEBAR_COLLAPSED_COOKIE}=${nextCollapsed ? "1" : "0"}; Path=/; Max-Age=31536000; SameSite=Lax${window.location.protocol === "https:" ? "; Secure" : ""}`;
  };

  const closeDrawer = () => {
    setDrawerOn(null);
    requestAnimationFrame(() => {
      const target = window.matchMedia("(max-width: 767px)").matches
        ? mobileMenuButton.current
        : window.matchMedia("(min-width: 1024px)").matches
          ? document.querySelector<HTMLButtonElement>("[data-sidebar-toggle-desktop]")
          : document.querySelector<HTMLButtonElement>("[data-sidebar-toggle-compact]");
      target?.focus();
    });
  };

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => {
      if (!desktop.matches || !drawerOpen) return;
      closeDrawer();
    };

    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [drawerOpen]);

  useEffect(() => {
    if (!drawerOpen) return;

    const panel = document.getElementById("workspace-sidebar");
    const mobile = window.matchMedia("(max-width: 767px)");
    const previousOverflow = document.body.style.overflow;
    const syncScrollLock = () => {
      document.body.style.overflow = mobile.matches ? "hidden" : previousOverflow;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeDrawer();
        return;
      }
      if (event.key !== "Tab" || !panel) return;

      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), [tabindex]:not([tabindex="-1"])'),
      ).filter((element) => element.offsetParent !== null);
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    syncScrollLock();
    mobile.addEventListener("change", syncScrollLock);
    document.addEventListener("keydown", onKeyDown);
    panel?.querySelector<HTMLButtonElement>("[data-sidebar-toggle-compact]")?.focus();

    return () => {
      mobile.removeEventListener("change", syncScrollLock);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [drawerOpen]);

  return (
    <div
      lang={locale}
      dir={direction}
      className="app-shell"
      data-sidebar-collapsed={collapsed}
    >
      <button
        type="button"
        className="workspace-sidebar-backdrop"
        data-sidebar-backdrop
        data-open={drawerOpen}
        aria-hidden="true"
        tabIndex={-1}
        onClick={closeDrawer}
      />
      <Sidebar
        locale={locale}
        brandSubtitle={brandSubtitle}
        groups={groups}
        home={home}
        footer={footer}
        collapsed={collapsed}
        drawerOpen={drawerOpen}
        onToggle={toggleSidebar}
        onClose={closeDrawer}
      />
      <main id="main" className="workspace-main min-w-0 px-4 py-[30px] md:px-8">
        <div className="workspace-mobilebar md:hidden">
          <button
            ref={mobileMenuButton}
            id="workspace-mobile-menu"
            type="button"
            className="workspace-mobile-menu"
            aria-label={translate(locale, "Open navigation")}
            aria-expanded={drawerOpen}
            aria-controls="workspace-sidebar"
            onClick={() => setDrawerOn(pathname)}
          >
            <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <Link href={home} className="workspace-mobile-brand">
            <span className="workspace-mobile-mark">SP</span>
            <span>School Pay</span>
          </Link>
        </div>
        <div className="app-content mx-auto max-w-[1152px]">
          {children}
        </div>
      </main>
    </div>
  );
}
