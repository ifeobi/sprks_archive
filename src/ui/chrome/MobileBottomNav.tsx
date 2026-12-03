"use client";

import type { ReactNode } from "react";

/* ═══ MobileBottomNav — phone tab bar (< md only) ═══
   The native-app bottom bar for SPRKS on a phone. Shows the five
   most-used destinations; "More" opens the full nav drawer (the
   sidebar slid over). Hidden at md+ where the persistent Sidebar
   carries navigation. Rendered as the last child of the main column
   in Chrome.tsx, so it takes real layout height on a phone (content
   shrinks above it) rather than floating over content — no overlap
   math, no fixed-position guesswork. Safe-area padding keeps it clear
   of the iPhone home indicator. */

type Tab = {
  id: string;
  label: string;
  icon: ReactNode;
};

/* The five phone destinations. `__more` is special-cased to open the
   nav drawer instead of routing. Ids verified against nav.ts:
   inbox / br-d-s (BR diamond stock) / cockpit / contacts. */
const TABS: Tab[] = [
  {
    id: "inbox",
    label: "Inbox",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" />
        <path d="M3 13h5l2 3h4l2-3h5" />
      </svg>
    ),
  },
  {
    id: "br-d-s",
    label: "Stock",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 3h12l3 6-9 12L3 9l3-6Z" />
        <path d="M3 9h18M9 3l3 18M15 3l-3 18" />
      </svg>
    ),
  },
  {
    id: "cockpit",
    label: "Cockpit",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 21a9 9 0 1 0-9-9" />
        <path d="M3 12h3M12 3v3M19 5l-2 2M12 12l4-3" />
      </svg>
    ),
  },
  {
    id: "contacts",
    label: "People",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
        <circle cx="9" cy="8" r="3.2" />
        <path d="M3.5 20a5.5 5.5 0 0 1 11 0" />
        <path d="M16.5 5.2a3.2 3.2 0 0 1 0 6M18 20a5.5 5.5 0 0 0-3-4.9" />
      </svg>
    ),
  },
  {
    id: "__more",
    label: "More",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
        <rect x="4" y="4" width="6.5" height="6.5" rx="1.4" />
        <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.4" />
        <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.4" />
        <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.4" />
      </svg>
    ),
  },
];

type Props = {
  active: string;
  onNavigate: (id: string) => void;
  /** Open the full nav drawer (the sidebar slid over) — wired to the
      "More" tab so the long tail of 30+ sections stays reachable. */
  onOpenMore: () => void;
  /** Is a destination reachable for the current user's entity scope? Returns
      false for e.g. BR Stock when the operator is OJ/GD-only, so the bar never
      shows a functional-looking tab that would just redirect away. "More" is
      always kept. Omit to show every tab. */
  isReachable?: (navId: string) => boolean;
};

export function MobileBottomNav({ active, onNavigate, onOpenMore, isReachable }: Props) {
  const tabs = TABS.filter((tab) => tab.id === "__more" || !isReachable || isReachable(tab.id));
  return (
    <nav
      className="md:hidden shrink-0 flex items-stretch border-t border-gray-200 bg-white"
      style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      aria-label="Primary"
    >
      {tabs.map((tab) => {
        const isMore = tab.id === "__more";
        const selected = !isMore && active === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => (isMore ? onOpenMore() : onNavigate(tab.id))}
            aria-label={tab.label}
            aria-current={selected ? "page" : undefined}
            className={
              "flex-1 flex flex-col items-center justify-center gap-0.5 py-1.5 transition-colors " +
              (selected ? "text-accent-ink" : "text-gray-400 hover:text-gray-600")
            }
          >
            <span className="w-[22px] h-[22px] flex items-center justify-center">{tab.icon}</span>
            <span className="text-[10px] font-medium leading-none">{tab.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
