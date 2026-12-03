/* ═══ HeaderToolbar — shared atoms for per-screen top-nav toolbars ═══
   Every screen portals its toolbar into HeaderLeftSlotContext. These
   atoms keep the visual grammar consistent: same divider width, same
   title size, same chip shape. Before this file the patterns were
   repeated inline across ~30 screens and drifted in subtle ways.

   Usage pattern (see Cockpit.tsx, OrdersTab.tsx, Singles.tsx):

     const headerLeftEl = useContext(HeaderLeftSlotContext);
     const headerLeftContent = (
       <>
         <HeaderCount n={12} />
         <HeaderDivider />
         <EntityFilter ... />              // or any primary control
         <HeaderDivider />
         <HeaderStatusChip tone="gray" icon="⚡" label="10:00 Volkov"
                           onClick={...} />
         <div className="ml-auto flex items-center gap-2 shrink-0">
           <+ New button>
           <view toggle>
         </div>
       </>
     );
     return (
       <>
         {headerLeftEl && createPortal(headerLeftContent, headerLeftEl)}
         ...body (no toolbar row)...
       </>
     );

   Ben's layout rules (2026-04-23 top-nav audit):
   — 48px band, every screen fills it.
   — Title always 15px semibold gray-900.
   — Divider always w-px h-5 bg-gray-200.
   — No second toolbar row below the top-nav.
   — PageSubtitle is retired; its content lives in HeaderStatusChip. */

"use client";

import { createContext, useContext } from "react";
import type { ReactNode, RefObject } from "react";
import { useFormat } from "@/lib/format";
import { HeaderLeftSlotContext } from "@/ui/chrome/Chrome";

/* Nested header slot — a HOST screen that owns part of the top-nav band
   (Books' section tabs) provides this context pointing at a
   display:contents element INSIDE its own portal content. The active child
   screen portals its controls (search / chips / actions) THERE instead of
   into the global HeaderLeftSlotContext, so the order [tabs → controls] is
   deterministic (no two-portals-into-one-node mount race) and ml-auto
   still resolves against the band's flex row. Children resolve
   `nested ?? global` — screens that also render standalone (Equipment
   under OJ's Supplies) keep working outside a host. Lives here (not in
   the host module) so consumers never import the host and the registry
   stays cycle-free. */
export const SectionHeaderSlotContext = createContext<HTMLElement | null>(null);

/* The one way a screen resolves its band slot: the host's nested slot when
   rendered inside a host (Books), the global slot otherwise (standalone
   routes — OJ Equipment, GD's parked ledgers). Screens must use THIS hook,
   not HeaderLeftSlotContext directly — a screen that portals into the global
   slot while a host is active lands its controls BEFORE the section tabs. */
export function useHeaderSlot(): HTMLElement | null {
  const nested = useContext(SectionHeaderSlotContext);
  const global = useContext(HeaderLeftSlotContext);
  return nested ?? global;
}

/** True when the screen is rendered standalone (no host slot) — used to show
    context a host would otherwise carry, e.g. the entity badge on GD's
    parked ledger routes. */
export function useIsStandaloneHeader(): boolean {
  return useContext(SectionHeaderSlotContext) === null;
}

export function HeaderTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="text-[15px] font-semibold text-gray-900 shrink-0">
      {children}
    </h2>
  );
}

export function HeaderDivider() {
  return <div className="w-px h-5 bg-gray-200 shrink-0" />;
}

/** Plain row count. Use for "how many items are on screen." */
export function HeaderCount({ n, suffix }: { n: number; suffix?: string }) {
  const fmt = useFormat();
  return (
    <span className="text-[11px] text-gray-500 tabular-nums shrink-0">
      {fmt.number(n)}
      {suffix ? ` ${suffix}` : ""}
    </span>
  );
}

/** Coloured unit pill for totals (ct, €, $, pcs). Tone = context: emerald
    for carats (stones), blue for money (OJ), orange for € retail (GD),
    gray as a neutral fallback. */
export function HeaderUnitPill({
  tone = "emerald",
  children,
}: {
  tone?: "emerald" | "blue" | "orange" | "gray";
  children: ReactNode;
}) {
  const toneClass =
    tone === "emerald"
      ? "bg-emerald-600 text-white"
      : tone === "blue"
      ? "bg-accent text-white"
      : tone === "orange"
      ? "bg-orange-600 text-white"
      : "bg-gray-500 text-white";
  return (
    <span
      className={`text-[10px] font-semibold px-2 py-px rounded-full tabular-nums shrink-0 ${toneClass}`}
    >
      {children}
    </span>
  );
}

/** Status chip — replaces the old PageSubtitle row. One compact element
    that carries an icon + count + label and can click to open a panel,
    apply a filter, or jump to a target row.

    Tones (semantic):
      red    = urgent (overdue, blocked)
      amber  = warning (soon, at-risk)
      blue   = new / unread (informational, check when convenient)
      gray   = contextual (today, next) */
export function HeaderStatusChip({
  tone,
  icon,
  label,
  active,
  onClick,
  title,
}: {
  tone: "red" | "amber" | "blue" | "gray";
  icon?: ReactNode;
  label: ReactNode;
  active?: boolean;
  onClick?: () => void;
  title?: string;
}) {
  const base = "shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11px] font-medium border whitespace-nowrap transition-colors";
  const activeStyles: Record<typeof tone, string> = {
    red:   "bg-red-100 border-red-300 text-red-800",
    amber: "bg-amber-100 border-amber-300 text-amber-800",
    blue:  "bg-blue-100 border-blue-300 text-blue-800",
    gray:  "bg-gray-200 border-gray-300 text-gray-800",
  };
  const idleStyles: Record<typeof tone, string> = {
    red:   "bg-red-50 border-red-200 text-red-700 hover:bg-red-100",
    amber: "bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100",
    blue:  "bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100",
    gray:  "bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100",
  };
  const cls = `${base} ${active ? activeStyles[tone] : idleStyles[tone]} ${onClick ? "cursor-pointer" : "cursor-default"}`;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cls}
      title={title}
      aria-pressed={onClick ? !!active : undefined}
    >
      {icon && <span className="leading-none">{icon}</span>}
      <span>{label}</span>
    </button>
  );
}

/** Search input sized to the canonical 240px width. Use inside the
    header portal. Include the clear-✕ and the search icon.

    Width is a flex-basis, not a fixed width: on a packed toolbar the
    search is the one control that stays usable when narrower, so it
    yields first (down to 120px) before the slot's overflow-x-clip
    backstop would start cutting buttons in half. With room it sits at
    exactly `width` (maxWidth pins it — flex-grow stays 0).

    The `inputRef` is forwarded to the underlying <input> so callers
    can programmatically focus (⌘F handler, "/" shortcut, etc.).
    Escape clears the field and blurs — universal behaviour, no opt-out. */
export function HeaderSearch({
  value,
  onChange,
  placeholder = "Search…",
  width = 240,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  width?: number;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  return (
    <div
      className="relative h-7 min-w-[120px]"
      style={{ flexBasis: width, maxWidth: width, flexShrink: 1 }}
      data-header-search
    >
      <svg
        className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-gray-400 pointer-events-none"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
      >
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 100-15 7.5 7.5 0 000 15z" />
      </svg>
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            onChange("");
            (e.currentTarget as HTMLInputElement).blur();
          }
        }}
        placeholder={placeholder}
        className="w-full h-7 pl-7 pr-6 text-[11px] border border-gray-200 rounded-md focus:outline-none focus:border-gray-400 placeholder-gray-400 bg-white"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          className="absolute right-1 top-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center text-gray-400 hover:text-gray-700 text-[10px]"
          aria-label="Clear search"
        >
          ✕
        </button>
      )}
    </div>
  );
}
