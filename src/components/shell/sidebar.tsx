"use client";

import { translate } from "@/lib/i18n";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavGroup } from "@/lib/roles";
import { PaletteTrigger } from "./command-palette";

type Props = {
  locale: string;
  brandSubtitle: string;
  groups: NavGroup[];
  /** Root path of the workspace; only matched exactly so it isn't always active. */
  home: string;
  footer: React.ReactNode;
  collapsed: boolean;
  drawerOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
};

type IconKind = "overview" | "people" | "file" | "calendar" | "check" | "wallet" | "book" | "bus" | "chart" | "message" | "bell" | "settings" | "sparkles";

function iconKindFor(href: string, home: string): IconKind {
  if (href === home) return "overview";
  if (/student|staff|employee|coordinator|user/.test(href)) return "people";
  if (/admission|document|certificate/.test(href)) return "file";
  if (/calendar|timetable|cover|schedule/.test(href)) return "calendar";
  if (/attendance|\/qr/.test(href)) return "check";
  if (/fee|billing|invoice|cash-book|reconciliation|expense|refund/.test(href)) return "wallet";
  if (/library|homework|content|resources|gradebook/.test(href)) return "book";
  if (/transport|vehicle|route|trip|tracking/.test(href)) return "bus";
  if (/report|result|exam|audit|plan/.test(href)) return "chart";
  if (/message|inbox|support|complaint|announcement/.test(href)) return "message";
  if (/notification|alert/.test(href)) return "bell";
  if (/assistant/.test(href)) return "sparkles";
  return "settings";
}

function NavigationIcon({ href, home }: { href: string; home: string }) {
  const kind = iconKindFor(href, home);
  return (
    <svg aria-hidden className="workspace-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {kind === "overview" && <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="5" rx="1.5" /><rect x="13.5" y="11.5" width="7" height="9" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /></>}
      {kind === "people" && <><circle cx="9" cy="8" r="3" /><path d="M3.5 20v-1.5A4.5 4.5 0 0 1 8 14h2a4.5 4.5 0 0 1 4.5 4.5V20" /><path d="M16 5.3a3 3 0 0 1 0 5.8M17 14.2a4.2 4.2 0 0 1 3.5 4.2V20" /></>}
      {kind === "file" && <><path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-11A1.5 1.5 0 0 1 5 19V5.5A2 2 0 0 1 7 3.5Z" /><path d="M14 3.5V8h4M8.5 12h7M8.5 16h7" /></>}
      {kind === "calendar" && <><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17M8 13h2M14 13h2M8 16.5h2" /></>}
      {kind === "check" && <><circle cx="12" cy="12" r="8.5" /><path d="m8 12 2.5 2.5L16 9" /></>}
      {kind === "wallet" && <><rect x="3.5" y="5.5" width="17" height="14" rx="2" /><path d="M3.5 9h17M15 14h2.5M6.5 5.5V4.8A1.3 1.3 0 0 1 8 3.5h10" /></>}
      {kind === "book" && <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5z" /><path d="M4 17.5A2.5 2.5 0 0 1 6.5 15H20M8 7h7M8 10.5h7" /></>}
      {kind === "bus" && <><path d="M5 18V6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5V18" /><path d="M5 9h14M5 15h14M8 18v2M16 18v2" /><circle cx="8" cy="12" r=".7" /><circle cx="16" cy="12" r=".7" /></>}
      {kind === "chart" && <><path d="M4 20V4M4 20h17" /><path d="m7 15 4-4 3 2 5-6" /><path d="M16 7h3v3" /></>}
      {kind === "message" && <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v9a2.5 2.5 0 0 1-2.5 2.5H10l-5.5 4v-4.5A2.5 2.5 0 0 1 4 14.5z" /><path d="M8 8h8M8 12h5" /></>}
      {kind === "bell" && <><path d="M18 9a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8M10 21h4" /><path d="M12 3V2" /></>}
      {kind === "settings" && <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.1 1.9-1.6 2.8-2.2-.2-.1.1-1.1 1.3h-3.2l-1.1-1.7-2.2.3-1.6-2.8 1.1-1.9-.1-.1L6.4 12l1.2-2.8 2.2.2.1-.1L11 7.5h3.2l1.1 1.7 2.2-.3 1.6 2.8z" transform="translate(-1 -1)" /></>}
      {kind === "sparkles" && <><path d="m12 3 1.3 5.7L19 10l-5.7 1.3L12 17l-1.3-5.7L5 10l5.7-1.3z" /><path d="m19 16 .7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7zM5 2l.6 2.4L8 5l-2.4.6L5 8l-.6-2.4L2 5l2.4-.6z" /></>}
    </svg>
  );
}

export function Sidebar({ locale, brandSubtitle, groups, home, footer, collapsed, drawerOpen, onToggle, onClose }: Props) {
  const pathname = usePathname();

  const isActive = (href: string) =>
    href === home ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <aside
      id="workspace-sidebar"
      className="workspace-sidebar"
      data-sidebar-panel
      data-collapsed={collapsed}
      data-drawer-open={drawerOpen}
      aria-label={translate(locale, drawerOpen ? "Navigation menu" : "Primary navigation")}
      role={drawerOpen ? "dialog" : undefined}
      aria-modal={drawerOpen ? true : undefined}
      onClickCapture={drawerOpen ? onClose : undefined}
    >
      <div className="workspace-sidebar-head">
        <Link href={home} className="workspace-sidebar-brand" aria-label="School Pay home">
          <span className="workspace-sidebar-mark">SP</span>
          <span className="workspace-sidebar-brand-copy">
            <span className="workspace-sidebar-brand-name">School Pay</span>
            <span className="workspace-sidebar-brand-subtitle">{brandSubtitle}</span>
          </span>
        </Link>
        <button
          type="button"
          className="workspace-sidebar-toggle workspace-sidebar-toggle-desktop"
          data-sidebar-toggle-desktop
          aria-label={translate(locale, collapsed ? "Expand sidebar" : "Collapse sidebar")}
          aria-expanded={!collapsed}
          aria-controls="workspace-sidebar"
          title={translate(locale, collapsed ? "Expand sidebar" : "Collapse sidebar")}
          onClick={onToggle}
        >
          <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3.5" y="4" width="17" height="16" rx="2" />
            <path d={collapsed ? "m10 8 4 4-4 4M7 4v16" : "m14 8-4 4 4 4M17 4v16"} />
          </svg>
        </button>
        <button
          type="button"
          className="workspace-sidebar-toggle workspace-sidebar-toggle-compact"
          data-sidebar-toggle-compact
          aria-label={translate(locale, drawerOpen ? "Close navigation" : "Expand navigation")}
          aria-expanded={drawerOpen}
          aria-controls="workspace-sidebar"
          title={translate(locale, drawerOpen ? "Close navigation" : "Expand navigation")}
          onClick={drawerOpen ? onClose : onToggle}
        >
          <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            {drawerOpen ? <path d="m6 6 12 12M18 6 6 18" /> : <><rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="m10 8 4 4-4 4M7 4v16" /></>}
          </svg>
          {!drawerOpen && <span aria-hidden className="workspace-sidebar-menu-caption">{translate(locale, "Menu")}</span>}
        </button>
      </div>

      <div className="workspace-sidebar-scroll" data-sidebar-scroll>
        <div className="workspace-sidebar-command"><PaletteTrigger locale={locale} /></div>
        {groups.map((g) => (
          <div className="workspace-sidebar-group" key={g.heading}>
            <p className="workspace-sidebar-group-heading">{g.heading}</p>
            <nav aria-label={g.heading} className="workspace-sidebar-nav">
              <ul className="workspace-sidebar-list">
                {g.items.map((item) => {
                  const active = isActive(item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        aria-label={item.label}
                        title={item.label}
                        className={`workspace-sidebar-link ${
                          active ? "bg-mint font-bold" : "hover:bg-canvas"
                        }`}
                      >
                        <NavigationIcon href={item.href} home={home} />
                        <span className="sidebar-label">{item.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>
        ))}
      </div>

      <div className="workspace-sidebar-footer">
        {footer}
        <p className="workspace-sidebar-credit">Developed by Muhammad Zain Khan</p>
      </div>
    </aside>
  );
}
