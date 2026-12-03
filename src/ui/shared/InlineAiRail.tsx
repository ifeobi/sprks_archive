"use client";

/* ═══ InlineAiRail — shared visual primitive for the 3 inline AI rails ═══

   Per the 2026-05-27 lock: SPRKS AI lives in three inline rails (Inbox
   conversation, Inquiry detail, Outreach) plus Cmd+K Spotlight on every
   other section. The three rails used to each grow their own chrome
   (different header styles, different card primitives, different
   footers). This module unifies the visual contract.

   What's shared:
   - Outer aside chrome (border-l + bg-white + flex-col + per-rail width).
   - Header band (sparkle ✦ + section name + active context + collapse
     chevron).
   - Body container (flex-1, scroll, padded, gray-50/40 bg so cards pop).
   - Footer strip: clickable chat-hint row → Spotlight, then a row of
     trust-dial chip (left) + "What is this?" KB chip (right).

   What's NOT shared:
   - Per-rail body content (each rail renders whatever data it has).
   - Per-rail width (260px on Inquiry, 320px on Inbox + Outreach).
   - Per-rail storage key for collapsed state.

   The Card primitive (InlineAiCard) is the unit body item — borderless-
   looking white card with a subtle bottom shadow that pops on the
   gray-50/40 body bg. Sentence-case 11px title, no shouty uppercase.

   Triggered by Ben: *"the coopilot in the 3 places should look the
   same i belive now in outreach its the rail? not like in the inbox
   and inquireis no?"* → *"yes pls do"* (extract + port). */

import { useEffect, useState, type ReactNode } from "react";

export type InlineAiRailShellProps = {
  /** Per-rail expanded width in px. Inquiry = 260; Inbox + Outreach = 320. */
  width: number;
  /** localStorage key that persists collapsed state per operator + per
      surface. Cross-tab synced via the `storage` event. */
  storageKey: string;
  /** Header: section identity in the small line ("SPRKS AI"). */
  title: string;
  /** Header: active-context line under the title (lane + descriptor, or
      hovered contact, or current ticket). Truncates with ellipsis. */
  subtitle?: ReactNode;
  /** Default-collapsed if no stored preference yet. Outreach defaults to
      collapsed=true (workflow surface, narrow canvases lose width); Inbox
      + Inquiry default to collapsed=false (operator usually wants the
      context visible). */
  defaultCollapsed?: boolean;
  /** Open Cmd+K Spotlight. Drives the chat-hint row's click — the rail
      doesn't host real chat yet; Spotlight is the canonical AI home. */
  onOpenSpotlight?: () => void;
  /** Open Settings → AI (the unified money home; the trust dial lives in
   *  its Agents folder since 2026-07-13). Drives the trust-dial chip. */
  onOpenAiBudget?: () => void;
  /** Open the Knowledge Base "Where SPRKS AI lives" concept. Drives the
      "What is this?" chip on the footer right edge. */
  onOpenKnowledgeBase?: (conceptId?: string) => void;
  /** Body content — whatever the surface wants to render. Renders inside
      a scrollable flex-1 div with px-3 py-3 + gray-50/40 bg + space-y-2
      so InlineAiCard children pop with their shadow. */
  children: ReactNode;
};

export function InlineAiRailShell({
  width,
  storageKey,
  title,
  subtitle,
  defaultCollapsed = false,
  onOpenSpotlight,
  onOpenAiBudget,
  onOpenKnowledgeBase,
  children,
}: InlineAiRailShellProps) {
  const [collapsed, setCollapsed] = useState<boolean>(defaultCollapsed);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw === "true") setCollapsed(true);
      else if (raw === "false") setCollapsed(false);
    } catch {
      /* private mode — no-op */
    }
  }, [storageKey]);

  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key !== storageKey || e.newValue == null) return;
      if (e.newValue === "true") setCollapsed(true);
      else if (e.newValue === "false") setCollapsed(false);
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, [storageKey]);

  const persist = (next: boolean) => {
    setCollapsed(next);
    try {
      window.localStorage.setItem(storageKey, String(next));
    } catch {
      /* no-op */
    }
  };

  if (collapsed) {
    return (
      <aside
        className="h-full flex flex-col items-center py-2 border-l border-gray-200 bg-gray-50/30 shrink-0 w-10"
        aria-label={`${title} rail (collapsed)`}
        data-collapsed="true"
      >
        <button
          type="button"
          onClick={() => persist(false)}
          className="text-[14px] text-gray-500 hover:text-gray-800"
          title={`Expand ${title} rail`}
          aria-label={`Expand ${title} rail`}
        >
          ◂
        </button>
        <span
          className="mt-2 text-[9px] uppercase tracking-wider text-gray-400"
          style={{ writingMode: "vertical-rl" }}
        >
          {title}
        </span>
      </aside>
    );
  }

  /* SSR-safe width — the collapsed-from-server case short-circuits
     above. Once mounted we render the live width. The `mounted` ref
     keeps the export honest for hydration-safe rendering even though
     the width doesn't actually change after mount. */
  const liveWidth = mounted ? width : width;

  return (
    <aside
      className="h-full flex flex-col border-l border-gray-200 bg-white shrink-0"
      style={{ width: liveWidth }}
      aria-label={`${title} rail`}
      data-collapsed="false"
    >
      {/* Header band — sparkle + title + sub-context + collapse chevron */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-gray-200 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[13px] text-gray-700" aria-hidden="true">✦</span>
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-gray-900 leading-none">
              {title}
            </div>
            {subtitle && (
              <div className="text-[10.5px] text-gray-500 mt-0.5 truncate">
                {subtitle}
              </div>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => persist(true)}
          className="text-[13px] text-gray-400 hover:text-gray-700 shrink-0 ml-2 w-6 h-6 inline-flex items-center justify-center rounded hover:bg-gray-50"
          title="Collapse rail"
          aria-label="Collapse rail"
        >
          ▸
        </button>
      </div>

      {/* Body — scrollable, gray-50/40 bg so cards pop with their shadow */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2 bg-gray-50/40">
        {children}
      </div>

      {/* Bottom strip — fused chat hint + trust + KB.
          Replaces the prior two-detached-bands pattern. Top sub-row is
          the chat hint (clickable to Spotlight); bottom sub-row is the
          trust-dial chip left + "What is this?" right. */}
      <div className="border-t border-gray-200 bg-white shrink-0">
        <button
          type="button"
          onClick={() => onOpenSpotlight?.()}
          className="w-full px-3 py-1.5 text-left text-[10.5px] text-gray-500 hover:bg-gray-50 transition-colors leading-snug border-b border-gray-100"
          title="Open Ask SPRKS (Cmd+K)"
        >
          Chat lands here when the spine wires. Press{" "}
          <span className="font-mono text-gray-700">⌘K</span> for Ask SPRKS.
        </button>
        <div className="px-3 py-1.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onOpenAiBudget}
            className="inline-flex items-center gap-1.5 text-[10.5px] text-gray-500 hover:text-gray-800"
            title="Open Settings → AI"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
            Supervised
          </button>
          <button
            type="button"
            onClick={() => onOpenKnowledgeBase?.("sprks-ai-surfaces")}
            className="text-[10.5px] text-gray-500 hover:text-gray-800"
            title="Open the Knowledge Base — where SPRKS AI lives"
          >
            What is this?
          </button>
        </div>
      </div>
    </aside>
  );
}

/* ─── InlineAiCard primitive ───
   Tighter than the prior inquiry-rail Card. Sentence-case 11px title
   (no shouty uppercase tracking). Subtle bottom shadow + firm border on
   white over the gray-50/40 body bg so the card pops visibly. */

export type InlineAiCardProps = {
  title: string;
  children: ReactNode;
  /** Quieter visual treatment for honest-empty states — reduces opacity
      so the card reads as "less important." */
  dim?: boolean;
  /** Optional small badge to the right of the title (count, tag, "AI"). */
  badge?: string;
};

export function InlineAiCard({ title, children, dim, badge }: InlineAiCardProps) {
  return (
    <div
      className={[
        "rounded-md border border-gray-200 bg-white p-2.5 shadow-[0_1px_0_rgba(0,0,0,0.02)]",
        dim ? "opacity-70" : "",
      ].join(" ")}
    >
      <div className="flex items-center gap-1.5 mb-1">
        <div className="text-[11px] font-medium text-gray-700">{title}</div>
        {badge !== undefined && (
          <span className="text-[9px] text-gray-700 bg-gray-50 border border-gray-200 px-1.5 py-0 rounded font-medium tabular-nums">
            {badge}
          </span>
        )}
      </div>
      <div className="text-[11.5px] text-gray-600 leading-relaxed">{children}</div>
    </div>
  );
}

/* ─── Durable fold store — operator overrides beat the view default ───
   Shared by the adaptive rails (Inbox conversation, Inquiry detail —
   moved here 2026-07-11 when the inquiry rail gained the adaptive
   treatment). Per (owner, section), DURABLE across reloads,
   localStorage-backed per surface key with an LRU cap so the record
   can't grow unbounded; corrupted/quota states degrade to the view
   defaults. Hydration-safe by mount discipline: the rails never SSR,
   so render-time reads see the browser store; the window guard is
   belt-and-braces. */
type FoldEntry = { at: number; s: Record<string, boolean> };
const FOLD_LRU_CAP = 200; /* owners remembered per surface */
const foldCaches = new Map<string, Map<string, FoldEntry>>();
function loadFolds(storeKey: string): Map<string, FoldEntry> {
  const cached = foldCaches.get(storeKey);
  if (cached) return cached;
  const fresh = new Map<string, FoldEntry>();
  foldCaches.set(storeKey, fresh);
  if (typeof window === "undefined") return fresh;
  try {
    const raw = window.localStorage.getItem(storeKey);
    if (raw) {
      const obj = JSON.parse(raw) as Record<string, FoldEntry>;
      for (const [k, v] of Object.entries(obj)) {
        if (v && typeof v === "object" && v.s && typeof v.s === "object")
          fresh.set(k, v);
      }
    }
  } catch {
    /* unreadable store → start clean, view defaults apply */
  }
  return fresh;
}
function persistFolds(storeKey: string, map: Map<string, FoldEntry>): void {
  if (typeof window === "undefined") return;
  const trimmed = [...map.entries()]
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, FOLD_LRU_CAP);
  try {
    window.localStorage.setItem(
      storeKey,
      JSON.stringify(Object.fromEntries(trimmed)),
    );
  } catch {
    /* quota — the in-memory cache still works this session */
  }
}
export function getRailFold(
  storeKey: string,
  ownerId: string,
  section: string,
): boolean | undefined {
  return loadFolds(storeKey).get(ownerId)?.s[section];
}
export function setRailFold(
  storeKey: string,
  ownerId: string,
  section: string,
  open: boolean,
): void {
  const map = loadFolds(storeKey);
  const entry = map.get(ownerId) ?? { at: 0, s: {} };
  entry.at = Date.now();
  entry.s[section] = open;
  map.set(ownerId, entry);
  persistFolds(storeKey, map);
}

/* ─── CollapsibleSection — a Section that folds to a one-line row ───
   Mirrors InlineAiCard's exact card chrome so expanded sections stay
   visually identical to the shared primitive; collapsed renders the
   approved row (chevron · title · essence). Shared by the adaptive
   rails since 2026-07-11. */
export function CollapsibleSection({
  title,
  essence,
  open,
  onToggle,
  order,
  children,
}: {
  title: string;
  essence?: string;
  open: boolean;
  onToggle: () => void;
  /** CSS flex order — the Inbox rail reflows one JSX block per view. */
  order?: number;
  children: ReactNode;
}) {
  const style = order !== undefined ? { order } : undefined;
  if (!open) {
    return (
      <button
        type="button"
        onClick={onToggle}
        style={style}
        className="w-full text-left rounded-md border border-gray-200 bg-white p-2.5 shadow-[0_1px_0_rgba(0,0,0,0.02)] flex items-center gap-1.5 hover:border-gray-300 transition-colors"
        title={`Expand ${title}`}
      >
        <span className="text-[11px] text-gray-400 leading-none" aria-hidden="true">
          ▸
        </span>
        <span className="text-[11px] font-medium text-gray-700 whitespace-nowrap">
          {title}
        </span>
        {essence && (
          <span className="ml-auto text-[10px] text-gray-400 truncate tabular-nums">
            {essence}
          </span>
        )}
      </button>
    );
  }
  return (
    <div
      style={style}
      className="rounded-md border border-gray-200 bg-white p-2.5 shadow-[0_1px_0_rgba(0,0,0,0.02)]"
    >
      <button
        type="button"
        onClick={onToggle}
        className="w-full flex items-center gap-1.5 mb-1 text-left"
        title={`Collapse ${title}`}
      >
        <span className="text-[11px] text-gray-400 leading-none" aria-hidden="true">
          ▾
        </span>
        <div className="text-[11px] font-medium text-gray-700">{title}</div>
      </button>
      <div className="text-[11.5px] text-gray-600 leading-relaxed">{children}</div>
    </div>
  );
}
