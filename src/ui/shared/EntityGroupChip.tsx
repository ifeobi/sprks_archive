"use client";

/* ═══ EntityGroupChip — a legal-entity chip that folds its brands into a
   dropdown ═══

   Part of the entity/brand switcher (2026-06-20). The top-nav filter row
   used to lay every legal entity AND every OJ brand out as flat peer chips
   (All · BR · OJ · GD · AA · AJ · HD · AU…). That doesn't scale: legal
   entities grow rarely, but OJ's brands keep multiplying, so the row ran off
   the edge. This chip is the fix — a legal entity that OWNS brands (today
   only SampleJewelryCo) renders as ONE chip with a caret; its brands live in a
   dropdown underneath it. The top row stays ~4 chips no matter how many
   brands exist.

   The selection contract is unchanged: this still calls `onChange` with a
   single entity/brand id (oj / aa / aj / hd / au…), exactly like the flat
   chips it replaces, and each row is an EXACT scope — the company row selects
   the company's own id (mirrors the old "OJ" chip), each brand row selects
   that brand. Books still resolve a brand to its legal entity downstream via
   ENTITY_META.acctEntity — nothing about that moves.

   Portal mechanics mirror OperatorPicker.tsx: the dropdown is portaled into
   `.sprks-root` (NOT raw <body> — body sits above the dark-mode CSS-var
   scope) and positioned `fixed` off the trigger rect, because the inbox
   top-nav toolbar is an `overflow-x-auto` scroller that clips a plain
   absolute popover. The dropdown is a plain disclosure of <button> rows
   (natively keyboard-focusable + Enter-activatable) rather than an ARIA
   listbox we'd have to give a full roving-tabindex keyboard model. */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ENTITY_META, type AllEntityId } from "@/ui/tokens";

export type EntityGroupOption = { id: string; label: string; title?: string };

/** Full display name for a brand/entity id ("SampleJewelryCo", "Antwerp
    Ateliers"), falling back to the option's own title/label for any id that
    isn't in the capability table. */
function fullName(opt: EntityGroupOption): string {
  const meta = ENTITY_META[opt.id as AllEntityId];
  return meta?.navLabel ?? meta?.label ?? opt.title ?? opt.label;
}

/** Brand dot color for an id, neutral gray when unknown. */
function dotColor(id: string): string {
  return ENTITY_META[id as AllEntityId]?.color ?? "#9ca3af";
}

type Props = {
  /** Chip text + breadcrumb prefix shown on the bar ("OJ" / "Sites"). */
  parentLabel: string;
  /** Top "All …" row: its label and the scope id it selects. The same scope id
      marks this chip active when no child is the live scope. */
  allLabel: string;
  allScopeId: string;
  /** Optional hover/tooltip for the "All …" row. */
  allTitle?: string;
  /** The site/brand options nested under this chip, in display order. */
  childrenOpts: EntityGroupOption[];
  /** Current selection — a child id, the allScopeId, or some other top-level id. */
  value: string;
  /** Whether THIS chip is the live scope. Resolved upstream because OJ and Sites
      share the "oj" scope for their "All" rows, so value alone can't decide. */
  active: boolean;
  onChange: (id: string) => void;
};

const DROPDOWN_W = 244;
/* Only surface a search box once the brand list is long enough to need it —
   keeps today's 4-brand menu clean while staying ready for "+5 more". */
const SEARCH_AT = 8;

export function EntityGroupChip({ parentLabel, allLabel, allScopeId, allTitle, childrenOpts, value, active, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  const selectedChild = childrenOpts.find((c) => c.id === value);
  /* The "All …" row is selected only when THIS chip owns the live scope — OJ and
     Sites both map their All row to "oj", so `active` (resolved upstream) breaks
     the tie and keeps exactly one chip lit. */
  const isAllSelected = active && value === allScopeId;
  const showSearch = childrenOpts.length >= SEARCH_AT;

  /* Chip label: the group code, plus "· AA" when a site/brand under it is the
     live scope, so the bar always shows exactly where you are. Suppress the suffix
     when the child's own code equals the group code (e.g. SampleJewelryCo under the OJ
     chip) so the bar reads "OJ", not "OJ · OJ". */
  const chipLabel =
    selectedChild && selectedChild.label !== parentLabel
      ? `${parentLabel} · ${selectedChild.label}`
      : parentLabel;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return childrenOpts;
    return childrenOpts.filter(
      (c) => c.label.toLowerCase().includes(q) || fullName(c).toLowerCase().includes(q),
    );
  }, [childrenOpts, query]);

  /* Position the portal under (or above) the trigger, clamped to viewport.
     The height estimate tracks the REAL row count (capped at the inner list's
     max-h) so a fixed over-estimate doesn't flip the short menu up needlessly. */
  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const r = triggerRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const estH = Math.min(336, 12 + (showSearch ? 44 : 0) + (childrenOpts.length + 1) * 30 + 9);
    const left = Math.min(Math.max(r.left, 8), vw - DROPDOWN_W - 8);
    const openUp = r.bottom + estH + 8 > vh && r.top - estH - 8 > 0;
    /* Down-branch is clamped so the menu can't render off the bottom edge —
       its own max-h + inner scroll then keep every row reachable. */
    const top = openUp ? r.top - 4 : Math.min(r.bottom + 4, Math.max(8, vh - estH - 8));
    setPos({ top, left, up: openUp });
  }, [open, showSearch, childrenOpts.length]);

  /* Close on outside click, Escape, or any ancestor scroll/resize (the
     trigger rides the toolbar's horizontal scroller). The menu's OWN inner
     scroll must NOT dismiss it. */
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || popRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onScroll = (e: Event) => {
      if (popRef.current && e.target instanceof Node && popRef.current.contains(e.target)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize, true);
    };
  }, [open]);

  /* Reset the search each time it opens. */
  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
  };

  const dropdown =
    open && pos
      ? createPortal(
          <div
            ref={popRef}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              top: pos.top,
              left: pos.left,
              width: DROPDOWN_W,
              transform: pos.up ? "translateY(-100%)" : undefined,
            }}
            className="z-[80] rounded-lg border border-gray-200 bg-white shadow-xl overflow-hidden"
          >
            {showSearch && (
              <div className="p-2 border-b border-gray-100">
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter…"
                  className="w-full px-2 py-1 text-[12px] border border-gray-200 rounded bg-white focus:outline-none focus:border-gray-400"
                />
              </div>
            )}
            <div className="max-h-[280px] overflow-y-auto py-1">
              {/* "All …" — the aggregate scope for this group (selects allScopeId,
                  e.g. oj = all of SampleJewelryCo). No colour dot: it's not one site. */}
              <button
                type="button"
                onClick={() => pick(allScopeId)}
                title={allTitle}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[12px] hover:bg-gray-50 ${
                  isAllSelected ? "bg-gray-50 text-gray-900 font-medium" : "text-gray-700"
                }`}
              >
                <span className="inline-flex items-center justify-center w-[7px] shrink-0" aria-hidden="true" />
                <span className="flex-1 min-w-0 truncate">{allLabel}</span>
                {isAllSelected && <span className="text-gray-500 text-[12px] shrink-0">✓</span>}
              </button>

              <div className="my-1 border-t border-gray-100" />

              {filtered.map((c) => {
                const selected = c.id === value;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => pick(c.id)}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-left hover:bg-gray-50 ${
                      selected ? "bg-gray-50" : ""
                    }`}
                  >
                    <span className="inline-flex items-center justify-center w-[7px] shrink-0" aria-hidden="true">
                      <span className="w-[7px] h-[7px] rounded-full" style={{ background: dotColor(c.id) }} />
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[12px] text-gray-800 truncate leading-tight">{fullName(c)}</span>
                    </span>
                    <span className="text-[10px] text-gray-400 shrink-0">{c.label}</span>
                    {selected && <span className="text-gray-600 text-[12px] shrink-0 ml-1">✓</span>}
                  </button>
                );
              })}

              {filtered.length === 0 && (
                <div className="px-3 py-4 text-center text-[11.5px] text-gray-400 italic">No match.</div>
              )}
            </div>
          </div>,
          (typeof document !== "undefined" && document.querySelector(".sprks-root")) || document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={selectedChild ? `${parentLabel} — ${fullName(selectedChild)}` : `${parentLabel} — ${allTitle ?? allLabel}`}
        aria-label={selectedChild ? `${parentLabel}, ${fullName(selectedChild)}` : parentLabel}
        aria-expanded={open}
        className={`inline-flex items-center gap-1 h-7 pl-2.5 pr-1.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
          active ? "bg-gray-900 text-white" : "text-gray-500 hover:bg-gray-100"
        }`}
      >
        <span>{chipLabel}</span>
        <svg
          width="10"
          height="10"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={`transition-transform ${open ? "rotate-180" : ""} ${active ? "opacity-80" : "opacity-60"}`}
        >
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>
      {dropdown}
    </>
  );
}
