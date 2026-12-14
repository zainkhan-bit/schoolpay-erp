"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { translate } from "@/lib/i18n";
import type { NavGroup } from "@/lib/roles";

type Command = { id: string; label: string; group: string; href: string; hint?: string };

export const OPEN_PALETTE = "sp:open-palette";

/** "g" then one of these keys jumps straight to a page. */
const GO_KEYS: Record<string, { label: string; href: string }> = {
  i: { label: "Messages", href: "/inbox" },
  n: { label: "Notifications", href: "/notifications" },
  c: { label: "Calendar", href: "/calendar" },
  a: { label: "My account", href: "/account" },
  s: { label: "Help & support", href: "/support" },
};

const SHORTCUTS: [string, string][] = [
  ["Ctrl K  /  ⌘ K", "Open this command palette"],
  ["/", "Search this page’s list (or open the palette)"],
  ["g  then  h", "Go to your dashboard"],
  ...Object.entries(GO_KEYS).map(([k, v]) => [`g  then  ${k}`, `Go to ${v.label}`] as [string, string]),
  ["?", "Show keyboard shortcuts"],
  ["Esc", "Close a dialog"],
];

export function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

/** Ranks a command for a query: every word must appear; earlier and label matches rank higher. */
export function scoreCommand(c: { label: string; group: string }, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  const label = c.label.toLowerCase();
  const hay = `${label} ${c.group.toLowerCase()}`;
  let score = 0;
  for (const w of words) {
    const at = hay.indexOf(w);
    if (at < 0) return 0;
    score += label.startsWith(w) ? 30 : label.includes(` ${w}`) ? 20 : at < label.length ? 10 : 4;
  }
  return score;
}

/**
 * Command palette (Ctrl/⌘ K) and the workspace keyboard shortcuts.
 * Jumps to any page of the person's role, searches records, and lists the shortcuts.
 */
export function CommandPalette({ groups, home, searchable, locale = "en", direction = "ltr" }: { groups: NavGroup[]; home: string; searchable: boolean; locale?: string; direction?: "ltr" | "rtl" }) {
  const t = (label: string) => translate(locale, label);
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [help, setHelp] = useState(false);

  const commands = useMemo<Command[]>(() => {
    const seen = new Set<string>();
    const out: Command[] = [];
    const add = (c: Command) => { if (!seen.has(c.href)) { seen.add(c.href); out.push(c); } };
    add({ id: "home", label: "Dashboard", group: "Go to", href: home, hint: "g h" });
    for (const g of groups) for (const i of g.items) add({ id: i.href, label: i.label, group: g.heading, href: i.href });
    for (const [k, v] of Object.entries(GO_KEYS)) add({ id: v.href, label: v.label, group: "Go to", href: v.href, hint: `g ${k}` });
    add({ id: "password", label: "Change password", group: "Account", href: "/account#password" });
    add({ id: "language", label: "Language preferences", group: "Account", href: "/account/language" });
    add({ id: "signout", label: "Sign out", group: "Account", href: "/sign-out" });
    return out;
  }, [groups, home]);

  const results = useMemo(() => {
    const q = query.trim();
    const ranked = commands
      .map((c, i) => ({ c, s: Math.max(scoreCommand(c, q), scoreCommand({ label: translate(locale, c.label), group: translate(locale, c.group) }, q)), i }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s || a.i - b.i)
      .map((r) => r.c)
      .slice(0, q ? 12 : 40);
    if (q && searchable) ranked.push({ id: "search", label: `Search records for “${q}”`, group: "Search", href: `/search?q=${encodeURIComponent(q)}` });
    return ranked;
  }, [commands, query, searchable, locale]);

  const open = (showHelp = false) => {
    setHelp(showHelp);
    setQuery("");
    setActive(0);
    if (!dialog.current?.open) dialog.current?.showModal();
    requestAnimationFrame(() => input.current?.focus());
  };
  const close = () => dialog.current?.close();
  const go = (href: string) => {
    close();
    if (href === "/sign-out") window.location.assign(href);
    else router.push(href);
  };

  // stable handler refs so the global listener is attached once
  const openRef = useRef(open);
  const goRef = useRef(go);
  useEffect(() => { openRef.current = open; goRef.current = go; });

  useEffect(() => {
    let pendingG = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (dialog.current?.open) close();
        else openRef.current();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || dialog.current?.open) return;
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "/") {
        e.preventDefault();
        const field = document.querySelector<HTMLInputElement>("#main [role=search]:not([data-global]) input[name=q]") ?? document.querySelector<HTMLInputElement>("#main [role=search] input[name=q]");
        if (field) {
          const panel = field.closest("details");
          if (panel) panel.open = true;
          field.focus();
          field.select();
        } else openRef.current();
        return;
      }
      if (e.key === "?") { e.preventDefault(); openRef.current(true); return; }
      if (e.key === "g") { pendingG = Date.now(); return; }
      if (pendingG && Date.now() - pendingG < 1200) {
        pendingG = 0;
        const target = e.key === "h" ? home : GO_KEYS[e.key]?.href;
        if (target) { e.preventDefault(); goRef.current(target); }
      }
    };
    const onOpen = () => openRef.current();
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE, onOpen);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener(OPEN_PALETTE, onOpen); };
  }, [home]);

  const current = Math.min(active, Math.max(results.length - 1, 0));

  return (
    <dialog
      ref={dialog}
      aria-label={t("Command palette")}
      lang={locale}
      dir={direction}
      className="no-print anim-pop m-auto mt-[12vh] w-[min(560px,calc(100vw-32px))] rounded-16 border border-line bg-paper p-0 text-ink shadow-card backdrop:bg-ink/40"
      onClick={(e) => { if (e.target === dialog.current) close(); }}
    >
      <div className="flex items-center gap-2 border-b border-line px-4">
        <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-muted"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input
          ref={input}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setActive(0); setHelp(false); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((current + 1) % Math.max(results.length, 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((current - 1 + results.length) % Math.max(results.length, 1)); }
            else if (e.key === "Enter" && results[current]) { e.preventDefault(); go(results[current].href); }
          }}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-results"
          aria-activedescendant={results[current] ? `palette-${current}` : undefined}
          aria-label={t("Type a page, action or record to search")}
          dir="auto"
          placeholder={t(searchable ? "Jump to a page or search records…" : "Jump to a page…")}
          className="h-[52px] w-full bg-transparent text-[14px] outline-none placeholder:text-muted"
        />
        <kbd className="shrink-0 rounded-[6px] border border-line px-[6px] py-[2px] text-[10px] text-muted">Esc</kbd>
      </div>
      {help ? (
        <div className="p-4">
          <p className="text-[11px] font-bold text-muted uppercase">{t("Keyboard shortcuts")}</p>
          <dl className="mt-2 divide-y divide-line text-[12px]">
            {SHORTCUTS.map(([k, d]) => (
              <div key={k} className="flex items-center justify-between gap-4 py-2">
                <dt className="text-ink">{d}</dt>
                <dd><kbd className="rounded-[6px] border border-line bg-canvas px-2 py-[2px] font-mono text-[11px] whitespace-pre text-ink">{k}</kbd></dd>
              </div>
            ))}
          </dl>
        </div>
      ) : (
        <ul id="palette-results" role="listbox" aria-label={t("Results")} className="max-h-[50vh] overflow-y-auto p-2">
          {results.length === 0 && <li className="px-3 py-6 text-center text-[12px] text-muted">Nothing matches “{query}”.</li>}
          {results.map((c, i) => (
            <li
              key={c.id + c.href}
              id={`palette-${i}`}
              role="option"
              aria-selected={i === current}
              onMouseMove={() => setActive(i)}
              onClick={() => go(c.href)}
              className={`flex cursor-pointer items-center justify-between gap-3 rounded-12 px-3 py-[10px] text-[13px] ${i === current ? "bg-mint" : ""}`}
            >
              <span className="min-w-0 truncate"><span className="font-bold text-ink">{t(c.label)}</span> <span className="text-[11px] text-muted">{t(c.group)}</span></span>
              {c.hint && <kbd className="shrink-0 rounded-[6px] border border-line px-[6px] py-[1px] font-mono text-[10px] text-muted">{c.hint}</kbd>}
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center justify-between border-t border-line px-4 py-2 text-[10px] text-muted">
        <span>{t("↑ ↓ to move · Enter to open")}</span>
        <button type="button" onClick={() => setHelp((h) => !h)} className="font-bold text-brand hover:underline">{t(help ? "Back to results" : "Keyboard shortcuts (?)")}</button>
      </div>
    </dialog>
  );
}

/** Opens the command palette; shown in the sidebar so it's discoverable without the shortcut. */
export function PaletteTrigger({ locale = "en" }: { locale?: string }) {
  const t = (label: string) => translate(locale, label);
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_PALETTE))}
      aria-label={t("Jump to a page or action")}
      title={`${t("Jump to a page or action")} · Ctrl K`}
      className="sidebar-palette no-print flex h-10 w-full items-center gap-2 rounded-12 border border-line bg-canvas px-3 text-[12px] text-muted hover:border-brand"
    >
      <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <span className="sidebar-palette-label flex-1 text-start">{t("Jump to…")}</span>
      <kbd className="rounded-[6px] border border-line bg-paper px-[5px] text-[10px]">Ctrl K</kbd>
    </button>
  );
}
