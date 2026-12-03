"use client";

import {
  useState,
  useMemo,
  useRef,
  useEffect,
  useCallback,
  useTransition,
} from "react";
import { icons } from "@/ui/Icons";
import { findLabelById } from "@/ui/chrome/nav";
import { submitKnowledgeBaseReport, countPendingReports } from "@/ui/knowledge-base/reportAction";
import { StatusDocBoard } from "@/ui/knowledge-base/StatusDocBoard";
import { SystemMapBoard } from "@/ui/knowledge-base/SystemMapBoard";
import {
  concepts,
  conceptById,
  howtos,
  faqs,
  glossary,
  screenTipByScreen,
  FAQ_GROUP_LABELS,
  FAQ_GROUP_ORDER,
  GLOSSARY_GROUP_LABELS,
  GLOSSARY_GROUP_ORDER,
  type KnowledgeBaseCategory,
  type EntryWidth,
  type SettingsTarget,
  type ConceptEntry,
  type ConceptDiagram,
  type DiagramNode,
  type DiagramSwatch,
  type HowToEntry,
  type FaqEntry,
  type GlossaryEntry,
} from "@/data/knowledge-base";
import {
  CONCEPT_GROUP_LABELS,
  CONCEPT_GROUP_ORDER,
} from "@/data/knowledge-base/concepts";

/* ═══ KnowledgeBaseModal — large centered modal for the living wiki ════

   Shape: a big floating panel (not a full-screen takeover, not a thin
   drawer). Opens via the avatar popup or ⌘?. The backdrop dims the app
   behind so the modal is the focus, but the app stays visible around
   the edges — you can see what you were working on.

   Dimensions:
     Width  — min(1280px, 95vw)
     Height — min(880px, 92vh)

   Layout inside the modal:
     [Header strip — Knowledge Base · search · tabs · close]
     ┌──────────────┬────────────────────────────────────────┐
     │ TOC sidebar  │ Scrollable document stack              │
     │ (220px)      │  — hero + diagram + body per entry     │
     └──────────────┴────────────────────────────────────────┘

   Per-entry width: every concept / how-to / FAQ entry can opt into
   a wider canvas via `width: "wide" | "full"`. Default is "narrow"
   (820 px — comfortable prose-reading width). "wide" gets ~1080 px
   for entries with embedded boards or wide diagrams. "full" caps
   only at the pane width, for the rare entry that genuinely needs
   every pixel. The pane itself is wide; each card centers its own
   body within. So a tab can mix narrow prose with wide boards and
   the reading width stays right for each.

   Content source of truth lives in src/data/knowledge-base/. Grow it
   by adding entries there — this file renders whatever's in the data.

   Features:
   - Concepts TOC groups entries by `group` (cockpit / desk / entity /
     cross / rfid) so the 25+ entries stay scannable.
   - Cross-tab search: a non-empty query shows a unified Results view
     spanning all 4 tabs, each result grouped by tab with count chips.
   - Screen tip hero: when `currentScreen` is passed, the matching tip
     renders at the top of the content pane as a muted amber card.
   - Inline cross-links: `[[concept-id]]` inside a body turns into a
     clickable link that scrolls to the target concept.
   - Scroll-spy: IntersectionObserver on entry cards syncs the active
     TOC item as the user scrolls the content pane.
   - "Updated" chip: concepts with an `updatedAt` within 14 days show
     a muted "Updated · DD MMM" chip next to the title. */

const UPDATED_WINDOW_DAYS = 14;
const NOW_MS = Date.now();

/* ─── Width helpers ───
   Each card opts into a max-width that matches its content shape:
   - "narrow" (default): 820 px — comfortable prose-reading width.
   - "wide":  1080 px — for embedded boards / wide diagrams / 2-axis grids.
   - "full":  no cap   — uses the full pane.
   Self-centered with `mx-auto` so the eye still reads centered even
   when the surrounding pane is wider. */
function widthClass(width?: EntryWidth): string {
  if (width === "full") return "w-full";
  if (width === "wide") return "max-w-[1080px] mx-auto w-full";
  return "max-w-[820px] mx-auto w-full";
}

/* Pick the widest declared width across a section's entries. Drives the
   section's container, so the GroupHeader and every card inside share
   the same canvas — wide cards don't sit visually orphaned next to a
   narrow group divider. */
function pickSectionWidth(items: Array<{ width?: EntryWidth }>): EntryWidth {
  if (items.some((i) => i.width === "full")) return "full";
  if (items.some((i) => i.width === "wide")) return "wide";
  return "narrow";
}

export function KnowledgeBaseModal({
  open,
  onClose,
  onNavigate,
  currentScreen,
  initialRecentOnly,
  initialConceptId,
  onOpenSettings,
  onOpenBoardPanel,
}: {
  open: boolean;
  onClose: () => void;
  /** Jump to a nav id (screen) — used by "Jump to" chips on concepts / how-tos. */
  onNavigate?: (id: string) => void;
  /** Optional nav id of the screen the user was viewing when they opened
      the Knowledge Base. Drives the screen-tip hero at the top of the
      content pane. */
  currentScreen?: string;
  /** Pre-arms the "Recent only" filter. Wired from the avatar popup's
      "What's new" row. User can toggle the chip off to see everything. */
  initialRecentOnly?: boolean;
  /** Optional concept id to deep-link to. When set, the modal opens on
      the Concepts tab and scrolls to the target entry. Used by the
      Settings drawer "About …" chips so the reader pivots from
      "configure this" to "what is this?" without searching. */
  initialConceptId?: string;
  /** Open a Settings drawer at a specific tab — wired from the
      reverse-direction "Open this setting →" chip on concepts that
      declare `settingsTarget`. Closes the modal first. */
  onOpenSettings?: (screen: string, tab?: string) => void;
  /** Open a relocated monitoring panel on its board — wired from the
      "Open the queue →" chip on concepts whose `settingsTarget.kind` is
      `board-panel` (§3a). Closes the modal, navigates to the board, and
      auto-opens the panel overlay. */
  onOpenBoardPanel?: (screen: string, panel: string) => void;
}) {
  const [tab, setTab] = useState<KnowledgeBaseCategory>("concepts");
  const [query, setQuery] = useState("");
  const [recentOnly, setRecentOnly] = useState<boolean>(!!initialRecentOnly);
  /* Re-sync when the modal is re-opened via a different entry point. */
  useEffect(() => {
    if (open) setRecentOnly(!!initialRecentOnly);
  }, [open, initialRecentOnly]);
  const [activeAnchor, setActiveAnchor] = useState<string | null>(null);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const entryRefs = useRef<Map<string, HTMLElement>>(new Map());

  const tabs = useMemo(
    () => [
      { id: "concepts" as const, label: "Concepts", count: concepts.length },
      { id: "howto" as const, label: "How-to", count: howtos.length },
      { id: "faq" as const, label: "FAQ", count: faqs.length },
      { id: "glossary" as const, label: "Glossary", count: glossary.length },
    ],
    [],
  );

  /* A query turns every tab into a filtered view; no query = full list.
     When `recentOnly` is on, also require `updatedAt` within the 14-day
     freshness window (same check as the green Updated chip). */
  const filteredConcepts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return concepts.filter((c) => {
      if (recentOnly && !recentlyUpdated(c.updatedAt)) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.summary.toLowerCase().includes(q) ||
        c.body.toLowerCase().includes(q) ||
        (c.subtitle ?? "").toLowerCase().includes(q) ||
        c.tags.some((t) => t.includes(q))
      );
    });
  }, [query, recentOnly]);

  const filteredHowtos = useMemo(() => {
    const q = query.trim().toLowerCase();
    return howtos.filter((h) => {
      if (recentOnly && !recentlyUpdated(h.updatedAt)) return false;
      if (!q) return true;
      return (
        h.title.toLowerCase().includes(q) ||
        h.summary.toLowerCase().includes(q) ||
        h.steps.some((s) => s.toLowerCase().includes(q)) ||
        h.tags.some((t) => t.includes(q))
      );
    });
  }, [query, recentOnly]);

  const filteredFaqs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return faqs;
    return faqs.filter(
      (f) =>
        f.question.toLowerCase().includes(q) ||
        f.answer.toLowerCase().includes(q) ||
        f.tags.some((t) => t.includes(q)),
    );
  }, [query]);

  const filteredGlossary = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return glossary;
    return glossary.filter(
      (g) =>
        g.term.toLowerCase().includes(q) ||
        g.definition.toLowerCase().includes(q),
    );
  }, [query]);

  /* Cluster filtered concepts by group in the canonical order. */
  const conceptGroups = useMemo(() => {
    type Cluster = { group: NonNullable<ConceptEntry["group"]>; label: string; items: ConceptEntry[] };
    const bucket: Record<string, ConceptEntry[]> = {};
    for (const c of filteredConcepts) {
      const g = c.group ?? "cross";
      (bucket[g] ??= []).push(c);
    }
    const out: Cluster[] = [];
    for (const g of CONCEPT_GROUP_ORDER) {
      if (bucket[g]?.length) {
        out.push({ group: g, label: CONCEPT_GROUP_LABELS[g], items: bucket[g] });
      }
    }
    return out;
  }, [filteredConcepts]);

  /* Cluster filtered FAQs by their topic group in canonical order. */
  const faqGroups = useMemo(() => {
    type Cluster = { group: NonNullable<FaqEntry["group"]>; label: string; items: FaqEntry[] };
    const bucket: Record<string, FaqEntry[]> = {};
    for (const f of filteredFaqs) {
      const g = f.group ?? "navigation";
      (bucket[g] ??= []).push(f);
    }
    const out: Cluster[] = [];
    for (const g of FAQ_GROUP_ORDER) {
      if (bucket[g]?.length) {
        out.push({ group: g, label: FAQ_GROUP_LABELS[g], items: bucket[g] });
      }
    }
    return out;
  }, [filteredFaqs]);

  /* Cluster filtered Glossary by its topic group in canonical order. */
  const glossaryGroups = useMemo(() => {
    type Cluster = { group: NonNullable<GlossaryEntry["group"]>; label: string; items: GlossaryEntry[] };
    const bucket: Record<string, GlossaryEntry[]> = {};
    for (const g of filteredGlossary) {
      const key = g.group ?? "commercial";
      (bucket[key] ??= []).push(g);
    }
    const out: Cluster[] = [];
    for (const key of GLOSSARY_GROUP_ORDER) {
      if (bucket[key]?.length) {
        out.push({ group: key, label: GLOSSARY_GROUP_LABELS[key], items: bucket[key] });
      }
    }
    return out;
  }, [filteredGlossary]);

  /* When a query OR the recent-only filter is active, surface a tiny
     count-per-tab strip so the reader knows they can switch tabs to
     see more matches. Tab counts reflect the active filter. */
  const searchCounts = useMemo(() => {
    if (!query.trim() && !recentOnly) return null;
    return {
      concepts: filteredConcepts.length,
      howto: filteredHowtos.length,
      faq: filteredFaqs.length,
      glossary: filteredGlossary.length,
    };
  }, [query, recentOnly, filteredConcepts.length, filteredHowtos.length, filteredFaqs.length, filteredGlossary.length]);

  /* Reset scroll and clear active anchor when switching tabs. */
  useEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
    setActiveAnchor(null);
    entryRefs.current.clear();
  }, [tab]);

  /* Esc closes the modal. */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  /* Reset to Concepts each time the modal opens, so a prior session
     on e.g. Glossary doesn't linger. Also refresh the pending-report
     count so the header badge is live. */
  useEffect(() => {
    if (!open) return;
    setTab("concepts");
    setQuery("");
    setActiveAnchor(null);
    countPendingReports()
      .then((n) => setPendingCount(n))
      .catch(() => setPendingCount(0));
  }, [open]);

  /* Deep-link: when opened with `initialConceptId`, switch to the
     Concepts tab and scroll the target into view after the cards mount.
     We poll entryRefs across a few frames because the ref callbacks
     fire on commit and the modal's first render only writes the visible
     cards' refs. Once the target ref is present, scroll + activate
     and stop polling. */
  useEffect(() => {
    if (!open || !initialConceptId) return;
    setTab("concepts");
    let cancelled = false;
    let attempts = 0;
    const tryScroll = () => {
      if (cancelled) return;
      attempts += 1;
      const el = entryRefs.current.get(initialConceptId);
      if (el) {
        el.scrollIntoView({ behavior: "auto", block: "start" });
        setActiveAnchor(initialConceptId);
        return;
      }
      /* Up to ~600 ms (15 × 40 ms). After that, give up — the concept
         id is probably wrong; better to land on the Concepts tab top
         than to spin forever. */
      if (attempts < 15) {
        setTimeout(tryScroll, 40);
      }
    };
    /* Start after the next paint so the modal's first render has a
       chance to mount cards into entryRefs. */
    const t = setTimeout(tryScroll, 60);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [open, initialConceptId]);

  /* Click a TOC item → scroll the content pane to that entry and set
     the active highlight. */
  const scrollToAnchor = useCallback((id: string) => {
    const el = entryRefs.current.get(id);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    setActiveAnchor(id);
  }, []);

  /* Open a concept by id, switching to the Concepts tab first if needed. */
  const openConcept = useCallback(
    (id: string) => {
      if (tab !== "concepts") setTab("concepts");
      setTimeout(() => scrollToAnchor(id), tab !== "concepts" ? 60 : 0);
    },
    [tab, scrollToAnchor],
  );

  /* ─── Scroll spy — sync activeAnchor as the user scrolls ───
     IntersectionObserver fires with a top-rooted margin so the top-most
     ~20% of the pane counts as "in view". Whichever entry is closest to
     the top wins the active highlight. */
  useEffect(() => {
    if (!open) return;
    const pane = contentRef.current;
    if (!pane) return;
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          const id = (visible[0].target as HTMLElement).dataset.entryId;
          if (id) setActiveAnchor(id);
        }
      },
      { root: pane, rootMargin: "0px 0px -80% 0px", threshold: 0 },
    );
    entryRefs.current.forEach((el) => obs.observe(el));
    return () => obs.disconnect();
    /* re-subscribe on tab change: the map is rebuilt when tab flips. */
  }, [open, tab, filteredConcepts, filteredHowtos, filteredFaqs, filteredGlossary]);

  if (!open) return null;

  const screenTip = currentScreen ? screenTipByScreen.get(currentScreen) : undefined;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 scrim-modal z-40"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal panel */}
      <div
        className="fixed z-50 inset-0 flex items-center justify-center p-4 pointer-events-none"
        role="dialog"
        aria-modal="true"
        aria-label="SPRKS Knowledge Base"
      >
        <div
          className="pointer-events-auto w-full h-full max-w-[100vw] md:max-w-[1280px] max-h-[880px] bg-white rounded-2xl shadow-2xl border border-gray-200 flex flex-col overflow-hidden animate-[kbFadeIn_160ms_ease-out]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* ─── Header strip ─── */}
          <div className="flex items-center gap-3 px-5 py-3 border-b border-gray-200 shrink-0">
            <div className="w-8 h-8 rounded-lg bg-gray-100 flex items-center justify-center text-gray-600 shrink-0">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 2.5h5a2 2 0 0 1 2 2v9.5H5a2 2 0 0 1-2-2z" />
                <path d="M13 2.5h-3a2 2 0 0 0-2 2V14h3a2 2 0 0 0 2-2z" />
              </svg>
            </div>
            <div className="shrink-0">
              <div className="text-[14px] font-semibold text-gray-900 leading-tight">SPRKS Knowledge Base</div>
              <div className="text-[10px] text-gray-500 leading-tight font-mono">
                {concepts.length} concepts · {howtos.length} how-to · {faqs.length} FAQ · {glossary.length} terms
              </div>
            </div>

            <div className="w-px h-6 bg-gray-200 shrink-0 mx-1" />

            <div className="relative w-[280px] shrink-0">
              <svg
                className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 100-15 7.5 7.5 0 000 15z" />
              </svg>
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search the Knowledge Base…"
                className="w-full pl-8 pr-7 py-1.5 text-[12px] border border-gray-200 rounded-md focus:outline-none focus:border-gray-400 placeholder-gray-400 bg-gray-50"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center text-gray-400 hover:text-gray-700 text-[11px]"
                  aria-label="Clear search"
                >
                  ✕
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {tabs.map((t) => {
                const active = tab === t.id;
                const count =
                  searchCounts?.[t.id as keyof typeof searchCounts] ?? t.count;
                const dimmed = searchCounts && count === 0;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`px-3 py-1.5 text-[11.5px] font-medium rounded-md border whitespace-nowrap transition-colors ${
                      active
                        ? "border-gray-400 bg-gray-100 text-gray-900"
                        : dimmed
                          ? "border-gray-200 text-gray-300 hover:bg-gray-50"
                          : "border-gray-200 text-gray-500 hover:bg-gray-50"
                    }`}
                  >
                    {t.label}
                    <span
                      className={`ml-1.5 text-[10px] tabular-nums ${
                        searchCounts
                          ? count === 0
                            ? "text-gray-300"
                            : "text-gray-700 font-semibold"
                          : "text-gray-500"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex-1" />

            {/* Recent-only filter toggle — pre-armed when the modal opens
                via avatar popup → "What's new". */}
            <button
              type="button"
              onClick={() => setRecentOnly((p) => !p)}
              className={`shrink-0 text-[11px] font-medium rounded-md px-2 py-[3px] inline-flex items-center gap-1 border whitespace-nowrap transition-colors ${
                recentOnly
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : "border-gray-200 text-gray-500 hover:bg-gray-50"
              }`}
              title={recentOnly ? "Showing entries updated in the last 14 days — click to show all" : "Show only entries updated in the last 14 days"}
            >
              <span className="text-[12px] leading-none">✨</span>
              Recent only
            </button>

            {pendingCount > 0 && (
              <span
                className="shrink-0 text-[10px] font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-2 py-[3px] tabular-nums inline-flex items-center gap-1"
                title={`${pendingCount} reader report${pendingCount === 1 ? "" : "s"} waiting for the next audit session`}
              >
                <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 1.5v4.5M6 8.5v.01M6 10.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z" />
                </svg>
                {pendingCount} in review
              </span>
            )}

            <kbd className="text-[10px] text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded font-mono shrink-0">
              ⌘?
            </kbd>
            <button
              onClick={onClose}
              className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-gray-500 shrink-0 transition-colors"
              aria-label="Close"
              title="Close (Esc)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* ─── Body — TOC + content ─── */}
          <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
            {/* TOC sidebar */}
            <aside className="w-full md:w-[220px] md:shrink-0 min-h-[35vh] md:min-h-0 border-b md:border-b-0 md:border-r border-gray-200 bg-white flex flex-col">
              <div className="px-3 py-2.5 border-b border-gray-200">
                <div className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
                  {tabs.find((t) => t.id === tab)?.label}
                </div>
              </div>
              <div className="flex-1 overflow-y-auto py-1">
                {tab === "concepts" && (
                  <GroupedTOC
                    groups={conceptGroups.map((g) => ({
                      label: g.label,
                      items: g.items.map((c) => ({
                        id: c.id,
                        label: c.title,
                        iconKey: c.icon,
                      })),
                    }))}
                    activeId={activeAnchor}
                    onClick={scrollToAnchor}
                    emptyQuery={query}
                  />
                )}
                {tab === "howto" && (
                  <TOC
                    items={filteredHowtos.map((h) => ({ id: h.id, label: h.title }))}
                    activeId={activeAnchor}
                    onClick={scrollToAnchor}
                    emptyQuery={query}
                  />
                )}
                {tab === "faq" && (
                  <GroupedTOC
                    groups={faqGroups.map((g) => ({
                      label: g.label,
                      items: g.items.map((f) => ({ id: f.id, label: f.question })),
                    }))}
                    activeId={activeAnchor}
                    onClick={scrollToAnchor}
                    emptyQuery={query}
                  />
                )}
                {tab === "glossary" && (
                  <GroupedTOC
                    groups={glossaryGroups.map((g) => ({
                      label: g.label,
                      items: g.items.map((entry) => ({
                        id: entry.term,
                        label: entry.term,
                      })),
                    }))}
                    activeId={activeAnchor}
                    onClick={scrollToAnchor}
                    emptyQuery={query}
                  />
                )}
              </div>
              <div className="border-t border-gray-200 px-3 py-2 text-[10px] text-gray-500 leading-snug">
                Living knowledge base — grows with SPRKS.
              </div>
            </aside>

            {/* Content pane — wraps every card in the active tab. The
                pane itself spans the full available width; each card
                self-centers within using its own max-width based on
                `entry.width` ("narrow" / "wide" / "full"). This lets a
                single tab mix prose-narrow entries with wide-canvas
                board entries without forcing one width on everything. */}
            <div ref={contentRef} className="flex-1 overflow-y-auto bg-gray-50">
              <div className="px-4 py-6 space-y-4">
                {/* Screen-tip hero (only at top of Concepts tab) */}
                {tab === "concepts" && !query.trim() && screenTip && (
                  <div className={widthClass()}>
                    <ScreenTipCard
                      title={screenTip.title}
                      tips={screenTip.tips}
                    />
                  </div>
                )}

                {/* Search results header — only when a query is active;
                    recent-only alone uses the tab counts in the header. */}
                {searchCounts && query.trim() && (
                  <div className={widthClass()}>
                    <SearchCountsBanner
                      query={query}
                      counts={searchCounts}
                      activeTab={tab}
                      onSwitchTab={(t) => setTab(t)}
                    />
                  </div>
                )}

                {tab === "concepts" && (
                  <>
                    {filteredConcepts.length === 0 && (
                      <div className={widthClass()}>
                        <EmptyState query={query} />
                      </div>
                    )}
                    {conceptGroups.map((g) => {
                      const sectionWidth = pickSectionWidth(g.items);
                      return (
                        <section key={g.group} className={`space-y-4 ${widthClass(sectionWidth)}`}>
                          <GroupHeader label={g.label} count={g.items.length} />
                          {g.items.map((c) => (
                            <ConceptCard
                              key={c.id}
                              concept={c}
                              onRefMount={(el) => {
                                if (el) entryRefs.current.set(c.id, el);
                                else entryRefs.current.delete(c.id);
                              }}
                              onOpenConcept={openConcept}
                              onJumpToScreen={onNavigate}
                              onOpenSettings={onOpenSettings}
                              onOpenBoardPanel={onOpenBoardPanel}
                              currentScreen={currentScreen}
                              onReportFiled={(n) => setPendingCount(n)}
                            />
                          ))}
                        </section>
                      );
                    })}
                  </>
                )}

                {tab === "howto" && (
                  <>
                    {filteredHowtos.length === 0 && (
                      <div className={widthClass()}>
                        <EmptyState query={query} />
                      </div>
                    )}
                    {filteredHowtos.map((h) => (
                      <div key={h.id} className={widthClass(h.width)}>
                        <HowToCard
                          howto={h}
                          onRefMount={(el) => {
                            if (el) entryRefs.current.set(h.id, el);
                            else entryRefs.current.delete(h.id);
                          }}
                          onJumpToScreen={onNavigate}
                        />
                      </div>
                    ))}
                  </>
                )}

                {tab === "faq" && (
                  <>
                    {faqGroups.length === 0 && (
                      <div className={widthClass()}>
                        <EmptyState query={query} />
                      </div>
                    )}
                    {faqGroups.map((g) => {
                      const sectionWidth = pickSectionWidth(g.items);
                      return (
                        <section key={g.group} className={`space-y-3 ${widthClass(sectionWidth)}`}>
                          <GroupHeader label={g.label} count={g.items.length} />
                          {g.items.map((f) => (
                            <FaqCard
                              key={f.id}
                              faq={f}
                              onRefMount={(el) => {
                                if (el) entryRefs.current.set(f.id, el);
                                else entryRefs.current.delete(f.id);
                              }}
                              onOpenConcept={openConcept}
                              currentScreen={currentScreen}
                              onReportFiled={(n) => setPendingCount(n)}
                            />
                          ))}
                        </section>
                      );
                    })}
                  </>
                )}

                {tab === "glossary" && (
                  <>
                    {glossaryGroups.length === 0 && (
                      <div className={widthClass()}>
                        <EmptyState query={query} />
                      </div>
                    )}
                    {glossaryGroups.map((g) => (
                      <section key={g.group} className={`space-y-3 ${widthClass()}`}>
                        <GroupHeader label={g.label} count={g.items.length} />
                        <GlossaryTable
                          items={g.items}
                          onOpenConcept={openConcept}
                          refs={entryRefs.current}
                          currentScreen={currentScreen}
                          onReportFiled={(n) => setPendingCount(n)}
                        />
                      </section>
                    ))}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
      <style>{"@keyframes kbFadeIn{from{opacity:0;transform:scale(0.97)}to{opacity:1;transform:scale(1)}}"}</style>
    </>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   GROUP HEADER (content pane)
   ═══════════════════════════════════════════════════════════════════ */

function GroupHeader({ label, count }: { label: string; count: number }) {
  return (
    <div className="flex items-baseline gap-2 pt-2 pb-1">
      <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">
        {label}
      </div>
      <div className="text-[10px] tabular-nums text-gray-400">{count}</div>
      <div className="flex-1 h-px bg-gray-200" />
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   SEARCH COUNTS BANNER — shown when a query is active
   ═══════════════════════════════════════════════════════════════════ */

function SearchCountsBanner({
  query,
  counts,
  activeTab,
  onSwitchTab,
}: {
  query: string;
  counts: { concepts: number; howto: number; faq: number; glossary: number };
  activeTab: KnowledgeBaseCategory;
  onSwitchTab: (t: KnowledgeBaseCategory) => void;
}) {
  const total = counts.concepts + counts.howto + counts.faq + counts.glossary;
  if (total === 0) return null;
  const order: Array<{ key: KnowledgeBaseCategory; label: string; n: number }> = [
    { key: "concepts", label: "Concepts", n: counts.concepts },
    { key: "howto", label: "How-to", n: counts.howto },
    { key: "faq", label: "FAQ", n: counts.faq },
    { key: "glossary", label: "Glossary", n: counts.glossary },
  ];
  return (
    <div className="bg-amber-50/60 border border-amber-200/80 rounded-xl px-4 py-2.5 flex items-center gap-3 flex-wrap">
      <div className="text-[11.5px] text-amber-900">
        <span className="font-semibold">{total}</span> matches for{" "}
        <span className="font-mono font-semibold">&ldquo;{query.trim()}&rdquo;</span>
      </div>
      <div className="flex-1" />
      <div className="flex gap-1 flex-wrap">
        {order
          .filter((o) => o.n > 0 && o.key !== activeTab)
          .map((o) => (
            <button
              key={o.key}
              onClick={() => onSwitchTab(o.key)}
              className="text-[10.5px] px-2 py-[3px] rounded-md border border-amber-300/80 bg-white text-amber-900 hover:border-amber-500 transition-colors"
            >
              Also in {o.label} <span className="tabular-nums">({o.n})</span>
            </button>
          ))}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   SCREEN TIP CARD — "on this screen you can…"
   ═══════════════════════════════════════════════════════════════════ */

function ScreenTipCard({ title, tips }: { title: string; tips: string[] }) {
  return (
    <div className="bg-amber-50/60 border border-amber-200/80 rounded-xl p-4">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-[9px] font-semibold text-amber-900 uppercase tracking-wider">
          On this screen
        </span>
        <span className="text-[12px] font-semibold text-amber-900">{title}</span>
      </div>
      <ul className="space-y-1">
        {tips.map((t, i) => (
          <li key={i} className="text-[12px] text-amber-900/90 leading-snug flex gap-2">
            <span className="text-amber-600 shrink-0 mt-[3px]">·</span>
            <span>{t}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   TOC
   ═══════════════════════════════════════════════════════════════════ */

function TOC({
  items,
  activeId,
  onClick,
  emptyQuery,
}: {
  items: Array<{ id: string; label: string; sub?: string; iconKey?: string; mono?: boolean }>;
  activeId: string | null;
  onClick: (id: string) => void;
  emptyQuery: string;
}) {
  if (items.length === 0) {
    return (
      <div className="px-3 py-6 text-center text-[11px] text-gray-400">
        {emptyQuery.trim() ? `No match for "${emptyQuery.trim()}"` : "Nothing here yet."}
      </div>
    );
  }
  return (
    <ul className="py-1">
      {items.map((item) => (
        <TOCItem
          key={item.id}
          id={item.id}
          label={item.label}
          sub={item.sub}
          iconKey={item.iconKey}
          mono={item.mono}
          active={activeId === item.id}
          onClick={onClick}
        />
      ))}
    </ul>
  );
}

function TOCItem({
  id,
  label,
  sub,
  iconKey,
  mono,
  active,
  onClick,
}: {
  id: string;
  label: string;
  sub?: string;
  iconKey?: string;
  mono?: boolean;
  active: boolean;
  onClick: (id: string) => void;
}) {
  const icon = iconKey ? icons[iconKey] : null;
  return (
    <li>
      <button
        onClick={() => onClick(id)}
        className={`w-full text-left px-3 py-1.5 flex items-center gap-2 text-[11.5px] leading-tight transition-colors ${
          active
            ? "bg-gray-100 text-gray-900 font-semibold border-l-2 border-gray-900 pl-[10px]"
            : "text-gray-700 hover:bg-gray-50"
        }`}
        title={sub ?? label}
      >
        {icon && (
          <span className="w-4 h-4 flex items-center justify-center text-gray-500 shrink-0 [&>svg]:w-[14px] [&>svg]:h-[14px]">
            {icon}
          </span>
        )}
        <span className={`flex-1 truncate ${mono ? "font-mono text-[11px] tabular-nums" : ""}`}>
          {label}
        </span>
      </button>
    </li>
  );
}

/* Grouped TOC — flat TOC with section headings interleaved. Used by both
   the Concepts tab (group = cockpit/desk/entity/cross/rfid) and the FAQ
   tab (group = navigation/entities-money/jobs-docs/ai/…). */
function GroupedTOC({
  groups,
  activeId,
  onClick,
  emptyQuery,
}: {
  groups: Array<{ label: string; items: Array<{ id: string; label: string; iconKey?: string }> }>;
  activeId: string | null;
  onClick: (id: string) => void;
  emptyQuery: string;
}) {
  if (groups.length === 0) {
    return (
      <div className="px-3 py-6 text-center text-[11px] text-gray-400">
        {emptyQuery.trim() ? `No match for "${emptyQuery.trim()}"` : "Nothing here yet."}
      </div>
    );
  }
  return (
    <div className="py-1">
      {groups.map((g) => (
        <div key={g.label} className="mb-2">
          <div className="px-3 pt-2 pb-1 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
            {g.label}
          </div>
          <ul>
            {g.items.map((item) => (
              <TOCItem
                key={item.id}
                id={item.id}
                label={item.label}
                iconKey={item.iconKey}
                active={activeId === item.id}
                onClick={onClick}
              />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   CONCEPT CARD
   ═══════════════════════════════════════════════════════════════════ */

function ConceptCard({
  concept,
  onRefMount,
  onOpenConcept,
  onJumpToScreen,
  onOpenSettings,
  onOpenBoardPanel,
  currentScreen,
  onReportFiled,
}: {
  concept: ConceptEntry;
  onRefMount: (el: HTMLElement | null) => void;
  onOpenConcept: (id: string) => void;
  onJumpToScreen?: (id: string) => void;
  onOpenSettings?: (screen: string, tab?: string) => void;
  onOpenBoardPanel?: (screen: string, panel: string) => void;
  currentScreen?: string;
  onReportFiled?: (pendingCount: number) => void;
}) {
  const icon = concept.icon ? icons[concept.icon] : null;
  const related = (concept.related ?? [])
    .map((rid) => conceptById.get(rid))
    .filter((c): c is ConceptEntry => !!c);
  const updated = recentlyUpdated(concept.updatedAt);

  return (
    <article
      ref={(el) => {
        onRefMount(el);
        if (el) el.dataset.entryId = concept.id;
      }}
      id={`concept-${concept.id}`}
      className="bg-white border border-gray-200 rounded-xl p-5 scroll-mt-4"
    >
      {/* Hero — icon + title + subtitle + summary */}
      <header className="flex items-start gap-3 mb-3">
        {icon && (
          <div className="w-8 h-8 rounded-lg bg-gray-100 flex items-center justify-center text-gray-700 shrink-0 [&>svg]:w-[18px] [&>svg]:h-[18px]">
            {icon}
          </div>
        )}
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2 flex-wrap">
            <h2 className="text-[17px] font-semibold text-gray-900 leading-tight">
              {concept.title}
            </h2>
            {concept.subtitle && (
              <span className="text-[12px] text-gray-500 italic leading-tight">
                [{concept.subtitle}]
              </span>
            )}
            {updated && (
              <span className="text-[9.5px] font-semibold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-[1px]">
                Updated · {updated}
              </span>
            )}
          </div>
          <p className="text-[12.5px] text-gray-600 leading-snug mt-1">
            {concept.summary}
          </p>
        </div>
      </header>

      {/* Diagram */}
      {concept.diagram && (
        <div className="mb-4">
          <ConceptDiagramView
            diagram={concept.diagram}
            onOpenConcept={onOpenConcept}
            onJumpToScreen={onJumpToScreen}
          />
        </div>
      )}

      {/* Body prose — supports [[concept-id]] inline cross-links */}
      <ProseBody text={concept.body} onOpenConcept={onOpenConcept} />

      {/* Footer chips */}
      <FooterChips
        screens={concept.screens ?? []}
        related={related}
        settingsTarget={concept.settingsTarget}
        onJumpToScreen={onJumpToScreen}
        onOpenConcept={onOpenConcept}
        onOpenSettings={onOpenSettings}
        onOpenBoardPanel={onOpenBoardPanel}
      />

      {/* Report issue — files a dead-drop report into
          src/data/knowledge-base/_pending/ for the next Claude session. */}
      <ReportIssueRow
        targetId={concept.id}
        targetKind="concept"
        currentBody={concept.body}
        currentScreen={currentScreen}
        onFiled={onReportFiled}
      />
    </article>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   REPORT ISSUE ROW — tiny "something off?" affordance at the foot of
   each concept / FAQ / glossary entry. Collapsed by default; expands
   into a compact inline form. Submits through a server action that
   writes to src/data/knowledge-base/_pending/.

   Variants:
   - "card"   — full-width amber form block (concepts, FAQs).
   - "inline" — compact icon-only trigger used inline in glossary rows
                where vertical space is tight.
   ═══════════════════════════════════════════════════════════════════ */

function ReportIssueRow({
  targetId,
  targetKind,
  currentBody,
  currentScreen,
  onFiled,
  variant = "card",
}: {
  targetId: string;
  targetKind: "concept" | "faq" | "howto" | "glossary";
  currentBody?: string;
  currentScreen?: string;
  onFiled?: (pendingCount: number) => void;
  variant?: "card" | "inline";
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [isPending, startTransition] = useTransition();
  /* "idle" | "sent" | { error: string } */
  const [result, setResult] = useState<
    { kind: "idle" } | { kind: "sent"; file: string; pendingCount: number } | { kind: "error"; msg: string }
  >({ kind: "idle" });

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    startTransition(async () => {
      const r = await submitKnowledgeBaseReport({
        targetId,
        targetKind,
        issueText: trimmed,
        currentBody,
        currentScreen,
      });
      if (r.ok) {
        setResult({ kind: "sent", file: r.file, pendingCount: r.pendingCount });
        setText("");
        onFiled?.(r.pendingCount);
      } else {
        setResult({ kind: "error", msg: r.error });
      }
    });
  };

  if (!open && result.kind !== "sent") {
    if (variant === "inline") {
      return (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="shrink-0 text-gray-300 hover:text-amber-700 transition-colors opacity-60 hover:opacity-100"
          title="Report an issue with this term"
          aria-label="Report issue"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 1.5v4.5M6 8.5v.01M6 10.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z" />
          </svg>
        </button>
      );
    }
    return (
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="text-[10.5px] text-gray-400 hover:text-gray-700 transition-colors inline-flex items-center gap-1"
          title="File a short note for the next audit session"
        >
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 1.5v4.5M6 8.5v.01M6 10.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z" />
          </svg>
          Something off here?
        </button>
      </div>
    );
  }

  if (result.kind === "sent") {
    return (
      <div className={`${variant === "inline" ? "" : "mt-3"} text-[10.5px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1.5 flex items-center justify-between gap-3`}>
        <span>
          ✓ Report filed — <span className="font-mono">{result.file}</span>
          {result.pendingCount > 1 && (
            <span className="text-gray-500 ml-2">({result.pendingCount} in queue)</span>
          )}
        </span>
        <button
          type="button"
          onClick={() => { setResult({ kind: "idle" }); setOpen(false); }}
          className="text-emerald-700/70 hover:text-emerald-900 text-[11px]"
        >
          ✕
        </button>
      </div>
    );
  }

  return (
    <div className={`${variant === "inline" ? "" : "mt-3"} border border-amber-200 bg-amber-50/60 rounded-lg p-3 space-y-2`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[10.5px] font-semibold text-amber-900 uppercase tracking-wider">
            Report an issue
          </div>
          <div className="text-[11px] text-amber-900/80 leading-snug mt-0.5">
            What's wrong with this entry? The next Claude Code session reads the queue and fixes it.
          </div>
        </div>
        <button
          type="button"
          onClick={() => { setOpen(false); setText(""); setResult({ kind: "idle" }); }}
          className="text-amber-700/70 hover:text-amber-900 text-[11px] shrink-0"
          aria-label="Cancel"
        >
          ✕
        </button>
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={`e.g. "The BR lifecycle states are in the wrong order — dispatched comes after at-partner, not before."`}
        rows={3}
        className="w-full text-[12px] border border-amber-200 rounded-md p-2 bg-white focus:outline-none focus:border-amber-400 placeholder-gray-400 leading-relaxed"
        disabled={isPending}
        autoFocus
      />
      {result.kind === "error" && (
        <div className="text-[10.5px] text-red-700">Failed: {result.msg}</div>
      )}
      <div className="flex items-center justify-between gap-2">
        <div className="text-[10px] text-amber-900/60 tabular-nums">
          {text.trim().length}/2000
        </div>
        <button
          type="button"
          onClick={submit}
          disabled={isPending || !text.trim()}
          className="text-[11px] font-semibold px-3 py-1 rounded-md bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {isPending ? "Filing…" : "File report"}
        </button>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   HOW-TO CARD
   ═══════════════════════════════════════════════════════════════════ */

function HowToCard({
  howto,
  onRefMount,
  onJumpToScreen,
}: {
  howto: HowToEntry;
  onRefMount: (el: HTMLElement | null) => void;
  onJumpToScreen?: (id: string) => void;
}) {
  return (
    <article
      ref={(el) => {
        onRefMount(el);
        if (el) el.dataset.entryId = howto.id;
      }}
      id={`howto-${howto.id}`}
      className="bg-white border border-gray-200 rounded-xl p-5 scroll-mt-4"
    >
      <header className="mb-3">
        <h2 className="text-[17px] font-semibold text-gray-900 leading-tight">
          {howto.title}
        </h2>
        <p className="text-[12.5px] text-gray-600 leading-snug mt-1">
          {howto.summary}
        </p>
      </header>

      <ol className="space-y-2.5">
        {howto.steps.map((step, i) => (
          <li key={i} className="flex gap-3">
            <span className="w-6 h-6 rounded-full bg-gray-900 text-white text-[11px] font-semibold tabular-nums flex items-center justify-center shrink-0">
              {i + 1}
            </span>
            <span className="text-[12.5px] text-gray-700 leading-relaxed flex-1 pt-[3px]">
              {step}
            </span>
          </li>
        ))}
      </ol>

      <FooterChips
        screens={howto.screens ?? []}
        related={[]}
        onJumpToScreen={onJumpToScreen}
        onOpenConcept={() => {}}
      />
    </article>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   FAQ CARD
   ═══════════════════════════════════════════════════════════════════ */

function FaqCard({
  faq,
  onRefMount,
  onOpenConcept,
  currentScreen,
  onReportFiled,
}: {
  faq: FaqEntry;
  onRefMount: (el: HTMLElement | null) => void;
  onOpenConcept: (id: string) => void;
  currentScreen?: string;
  onReportFiled?: (pendingCount: number) => void;
}) {
  return (
    <article
      ref={(el) => {
        onRefMount(el);
        if (el) el.dataset.entryId = faq.id;
      }}
      id={`faq-${faq.id}`}
      className="bg-white border border-gray-200 rounded-xl p-5 scroll-mt-4"
    >
      <h2 className="text-[14px] font-semibold text-gray-900 leading-snug mb-2">
        {faq.question}
      </h2>
      <ProseBody text={faq.answer} onOpenConcept={onOpenConcept} />
      <ReportIssueRow
        targetId={faq.id}
        targetKind="faq"
        currentBody={faq.answer}
        currentScreen={currentScreen}
        onFiled={onReportFiled}
      />
    </article>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   GLOSSARY — 2-column table, alphabetical
   ═══════════════════════════════════════════════════════════════════ */

function GlossaryTable({
  items,
  onOpenConcept,
  refs,
  currentScreen,
  onReportFiled,
}: {
  items: GlossaryEntry[];
  onOpenConcept: (conceptId: string) => void;
  refs: Map<string, HTMLElement>;
  currentScreen?: string;
  onReportFiled?: (pendingCount: number) => void;
}) {
  if (items.length === 0) {
    return (
      <div className="bg-white border border-gray-200 rounded-xl p-6 text-center text-[12px] text-gray-400">
        Nothing here yet.
      </div>
    );
  }
  return (
    <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
      <dl className="divide-y divide-gray-100">
        {items.map((g) => (
          <div
            key={g.term}
            ref={(el) => {
              if (el) {
                refs.set(g.term, el);
                el.dataset.entryId = g.term;
              } else refs.delete(g.term);
            }}
            className="py-2.5 px-4 flex items-start gap-3 hover:bg-gray-50 transition-colors scroll-mt-4 group/row"
          >
            <dt className="text-[12px] font-semibold font-mono text-gray-900 shrink-0 w-20 tabular-nums pt-[2px]">
              {g.term}
            </dt>
            <dd className="text-[12px] text-gray-700 leading-relaxed flex-1 min-w-0">
              {g.definition}
              {g.concept && (
                <button
                  onClick={() => onOpenConcept(g.concept!)}
                  className="ml-2 text-[11px] text-gray-500 hover:text-gray-900 inline-flex items-center gap-1 font-medium transition-colors"
                >
                  → Concept
                </button>
              )}
            </dd>
            <div className="shrink-0 pt-[2px] opacity-0 group-hover/row:opacity-100 transition-opacity">
              <ReportIssueRow
                targetId={g.term}
                targetKind="glossary"
                currentBody={g.definition}
                currentScreen={currentScreen}
                onFiled={onReportFiled}
                variant="inline"
              />
            </div>
          </div>
        ))}
      </dl>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   DIAGRAMS — tree / flow / swatches
   ═══════════════════════════════════════════════════════════════════ */

function ConceptDiagramView({
  diagram,
  onOpenConcept,
  onJumpToScreen,
}: {
  diagram: ConceptDiagram;
  onOpenConcept: (id: string) => void;
  onJumpToScreen?: (id: string) => void;
}) {
  if (diagram.kind === "tree") {
    return <TreeDiagram diagram={diagram} onOpenConcept={onOpenConcept} onJumpToScreen={onJumpToScreen} />;
  }
  if (diagram.kind === "flow") {
    return <FlowDiagram diagram={diagram} onOpenConcept={onOpenConcept} onJumpToScreen={onJumpToScreen} />;
  }
  if (diagram.kind === "status-doc-board") {
    return <StatusDocBoard />;
  }
  if (diagram.kind === "system-map-board") {
    return <SystemMapBoard onOpenConcept={onOpenConcept} />;
  }
  return <SwatchesDiagram items={diagram.items} />;
}

function TreeDiagram({
  diagram,
  onOpenConcept,
  onJumpToScreen,
}: {
  diagram: Extract<ConceptDiagram, { kind: "tree" }>;
  onOpenConcept: (id: string) => void;
  onJumpToScreen?: (id: string) => void;
}) {
  const n = diagram.children.length;
  const centers = Array.from({ length: n }, (_, i) => ((i + 0.5) / n) * 100);
  const first = centers[0];
  const last = centers[n - 1];

  return (
    <DiagramFrame>
      <div className="flex justify-center pt-1">
        <ParentNode node={diagram.parent} onOpenConcept={onOpenConcept} onJumpToScreen={onJumpToScreen} />
      </div>

      <svg
        viewBox="0 0 100 20"
        preserveAspectRatio="none"
        className="w-full h-6 text-gray-300"
        fill="none"
        stroke="currentColor"
        aria-hidden="true"
      >
        <line x1="50" y1="0" x2="50" y2="10" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <line x1={first} y1="10" x2={last} y2="10" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {centers.map((x) => (
          <line key={x} x1={x} y1="10" x2={x} y2="20" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>

      <div className="flex items-stretch">
        {diagram.children.map((child) => (
          <div key={child.id} className="flex-1 flex justify-center min-w-0 px-1">
            <ChildNode node={child} onOpenConcept={onOpenConcept} onJumpToScreen={onJumpToScreen} />
          </div>
        ))}
      </div>
    </DiagramFrame>
  );
}

function FlowDiagram({
  diagram,
  onOpenConcept,
  onJumpToScreen,
}: {
  diagram: Extract<ConceptDiagram, { kind: "flow" }>;
  onOpenConcept: (id: string) => void;
  onJumpToScreen?: (id: string) => void;
}) {
  return (
    <DiagramFrame>
      <div className="relative pt-1">
        <div
          className="absolute top-[11px] h-[2px] bg-gray-200 rounded-full"
          style={{
            left: `calc(${(0.5 / diagram.steps.length) * 100}%)`,
            right: `calc(${(0.5 / diagram.steps.length) * 100}%)`,
          }}
          aria-hidden="true"
        />
        <div className="relative flex">
          {diagram.steps.map((step) => (
            <FlowStep
              key={step.id}
              step={step}
              onOpenConcept={onOpenConcept}
              onJumpToScreen={onJumpToScreen}
            />
          ))}
        </div>
      </div>
    </DiagramFrame>
  );
}

function FlowStep({
  step,
  onOpenConcept,
  onJumpToScreen,
}: {
  step: DiagramNode;
  onOpenConcept: (id: string) => void;
  onJumpToScreen?: (id: string) => void;
}) {
  const color = step.color ?? "#6b7280";
  const clickable = !!(step.concept || step.screen);
  const onClick = () => {
    if (step.concept) onOpenConcept(step.concept);
    else if (step.screen) onJumpToScreen?.(step.screen);
  };

  const content = (
    <>
      <div
        className="relative z-10 w-[22px] h-[22px] rounded-full border-[2.5px] bg-white"
        style={{ borderColor: color }}
      >
        <div
          className="absolute inset-[3px] rounded-full"
          style={{ backgroundColor: color, opacity: 0.3 }}
        />
      </div>
      <div className="mt-2 text-center">
        <div className="text-[11.5px] font-semibold leading-tight" style={{ color }}>
          {step.label}
        </div>
        {step.sub && (
          <div className="text-[10px] text-gray-500 leading-tight mt-0.5">
            {step.sub}
          </div>
        )}
      </div>
    </>
  );

  const wrapCls = "flex-1 flex flex-col items-center min-w-0";
  if (!clickable) return <div className={wrapCls}>{content}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${wrapCls} group cursor-pointer hover:brightness-110 transition-all`}
      title={step.concept ? `Open ${step.label}` : `Jump to ${step.screen}`}
    >
      {content}
    </button>
  );
}

function SwatchesDiagram({ items }: { items: DiagramSwatch[] }) {
  /* Switch to 3 columns once the diagram has 9 or more items. Two cols
     leaves an orphan row on odd counts ≥ 9 (e.g. 9 items = 4 balanced
     rows + 1 dangling swatch); three cols handles 9 / 12 / 15 cleanly. */
  const cols = items.length >= 9 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2";
  return (
    <DiagramFrame>
      <div className={`grid ${cols} gap-x-4 gap-y-2`}>
        {items.map((s) => (
          <SwatchRow key={s.label} swatch={s} />
        ))}
      </div>
    </DiagramFrame>
  );
}

function SwatchRow({ swatch }: { swatch: DiagramSwatch }) {
  const color = swatch.color;
  return (
    <div className="flex items-center gap-3">
      <div
        className="shrink-0 w-12 py-1 text-center rounded-md text-[12px] font-semibold font-mono tabular-nums"
        style={{
          color,
          backgroundColor: hexWithAlpha(color, 0.14),
          border: `1px solid ${hexWithAlpha(color, 0.4)}`,
        }}
      >
        {swatch.label}
      </div>
      {swatch.sub && (
        <div className="text-[12px] text-gray-700 leading-snug flex-1 min-w-0">
          {swatch.sub}
        </div>
      )}
    </div>
  );
}

function DiagramFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-5">
      {children}
    </div>
  );
}

function ParentNode({
  node,
  onOpenConcept,
  onJumpToScreen,
}: {
  node: DiagramNode;
  onOpenConcept: (id: string) => void;
  onJumpToScreen?: (id: string) => void;
}) {
  const clickable = !!(node.concept || node.screen);
  const onClick = () => {
    if (node.concept) onOpenConcept(node.concept);
    else if (node.screen) onJumpToScreen?.(node.screen);
  };

  const body = (
    <div className="px-4 py-2 rounded-lg bg-white border border-gray-400 text-center min-w-[130px] shadow-sm">
      <div className="text-[13px] font-semibold text-gray-900 leading-tight">
        {node.label}
      </div>
      {node.sub && (
        <div className="text-[10.5px] text-gray-500 leading-tight mt-0.5">
          {node.sub}
        </div>
      )}
    </div>
  );

  if (!clickable) return body;
  return (
    <button type="button" onClick={onClick} className="hover:opacity-90 transition-opacity" title={`Open ${node.label}`}>
      {body}
    </button>
  );
}

function ChildNode({
  node,
  onOpenConcept,
  onJumpToScreen,
}: {
  node: DiagramNode;
  onOpenConcept: (id: string) => void;
  onJumpToScreen?: (id: string) => void;
}) {
  const color = node.color ?? "#6b7280";
  const clickable = !!(node.concept || node.screen);
  const onClick = () => {
    if (node.concept) onOpenConcept(node.concept);
    else if (node.screen) onJumpToScreen?.(node.screen);
  };

  const body = (
    <div
      className="w-full min-h-[54px] px-2 py-2 rounded-lg text-center transition-all flex flex-col justify-center"
      style={{
        border: `1.5px solid ${color}`,
        backgroundColor: hexWithAlpha(color, 0.1),
      }}
    >
      <div className="text-[11.5px] font-semibold leading-tight" style={{ color }}>
        {node.label}
      </div>
      {node.sub && (
        <div className="text-[9.5px] text-gray-500 leading-tight mt-0.5">
          {node.sub}
        </div>
      )}
    </div>
  );

  if (!clickable) return <div className="w-full">{body}</div>;
  return (
    <button type="button" onClick={onClick} className="w-full hover:brightness-110 transition-all" title={node.concept ? `Open ${node.label}` : `Jump to ${node.screen}`}>
      {body}
    </button>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   FOOTER CHIPS — "Jump to" + "See also"
   Chips now show the friendly nav label (e.g. "BR · Stock · Singles")
   with the raw id as a muted monospace suffix. Hover for full tooltip.
   ═══════════════════════════════════════════════════════════════════ */

function FooterChips({
  screens,
  related,
  settingsTarget,
  onJumpToScreen,
  onOpenConcept,
  onOpenSettings,
  onOpenBoardPanel,
}: {
  screens: string[];
  related: ConceptEntry[];
  settingsTarget?: SettingsTarget;
  onJumpToScreen?: (id: string) => void;
  onOpenConcept: (id: string) => void;
  onOpenSettings?: (screen: string, tab?: string) => void;
  onOpenBoardPanel?: (screen: string, panel: string) => void;
}) {
  if (screens.length === 0 && related.length === 0 && !settingsTarget) return null;
  return (
    <div className="mt-4 pt-3 border-t border-gray-100 flex flex-wrap gap-x-5 gap-y-2">
      {screens.length > 0 && onJumpToScreen && (
        <div>
          <div className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
            Jump to
          </div>
          <div className="flex flex-wrap gap-1">
            {screens.map((s) => {
              const label = findLabelById(s);
              return (
                <button
                  key={s}
                  onClick={() => onJumpToScreen(s)}
                  className="text-[10.5px] px-2 py-[3px] rounded-md border border-gray-200 bg-white text-gray-700 hover:border-gray-400 hover:text-gray-900 transition-colors inline-flex items-center gap-1.5 max-w-full"
                  title={`Jump to ${label} · ${s}`}
                >
                  <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 9l6-6M4.5 3H9v4.5" />
                  </svg>
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {related.length > 0 && (
        <div>
          <div className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
            See also
          </div>
          <div className="flex flex-wrap gap-1">
            {related.map((r) => (
              <button
                key={r.id}
                onClick={() => onOpenConcept(r.id)}
                className="text-[10.5px] px-2 py-[3px] rounded-md border border-gray-200 bg-white text-gray-700 hover:border-gray-400 hover:text-gray-900 transition-colors inline-flex items-center gap-1"
                title={r.summary}
              >
                <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2 6h8M6.5 2.5L10 6l-3.5 3.5" />
                </svg>
                {r.title}
              </button>
            ))}
          </div>
        </div>
      )}
      {settingsTarget && (settingsTarget.kind === "board-panel" ? onOpenBoardPanel : onOpenSettings) && (
        <div>
          <div className="text-[9px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
            {settingsTarget.kind === "board-panel" ? "Go to" : "Configure"}
          </div>
          <button
            onClick={() =>
              settingsTarget.kind === "board-panel"
                ? onOpenBoardPanel?.(settingsTarget.screen, settingsTarget.tab)
                : onOpenSettings?.(settingsTarget.screen, settingsTarget.tab)
            }
            className="text-[10.5px] px-2 py-[3px] rounded-md border border-gray-300 bg-white text-gray-800 hover:border-gray-500 hover:text-gray-900 transition-colors inline-flex items-center gap-1.5 font-medium"
            title={settingsTarget.kind === "board-panel" ? "Open the board where this lives" : "Open the Settings drawer at this tab"}
          >
            <svg width="11" height="11" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="5" cy="5" r="2" />
              <path d="M7 5h9" />
              <circle cx="13" cy="10" r="2" />
              <path d="M2 10h9" />
              <circle cx="7" cy="15" r="2" />
              <path d="M9 15h7" />
            </svg>
            {settingsTarget.kind === "board-panel" ? "Open the queue" : "Open this setting"}
            <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 9l6-6M4.5 3H9v4.5" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   PROSE RENDERER + EMPTY STATE
   Prose understands:
     - paragraphs (separated by blank lines)
     - bullet lists (lines starting with "- ")
     - numbered lists (lines starting with "1. ")
     - inline `code` via backticks
     - inline [[concept-id]] cross-links that open the target concept
   ═══════════════════════════════════════════════════════════════════ */

function EmptyState({ query }: { query: string }) {
  return (
    <div className="bg-white border border-dashed border-gray-200 rounded-xl p-12 text-center">
      <div className="text-[12px] text-gray-400">
        {query.trim() ? `No entries match "${query.trim()}".` : "Nothing here yet."}
      </div>
    </div>
  );
}

function ProseBody({
  text,
  onOpenConcept,
}: {
  text: string;
  onOpenConcept?: (id: string) => void;
}) {
  const blocks = text.split(/\n\n+/);
  return (
    <div className="space-y-3">
      {blocks.map((block, i) => {
        const lines = block.split("\n");
        const isList = lines.every((l) => l.trim().startsWith("- ") || l.trim().startsWith("* "));
        const isNumList = lines.every((l) => /^\d+\.\s/.test(l.trim()));
        if (isList) {
          return (
            <ul key={i} className="space-y-1.5 pl-1">
              {lines.map((l, j) => (
                <li key={j} className="text-[12.5px] text-gray-700 leading-relaxed flex gap-2.5">
                  <span className="text-gray-400 shrink-0 mt-[3px]">·</span>
                  <span>{renderInline(l.replace(/^[-*]\s+/, ""), onOpenConcept)}</span>
                </li>
              ))}
            </ul>
          );
        }
        if (isNumList) {
          return (
            <ol key={i} className="space-y-1.5 pl-1">
              {lines.map((l, j) => {
                const m = l.match(/^(\d+)\.\s+(.*)$/);
                const num = m ? m[1] : String(j + 1);
                const rest = m ? m[2] : l;
                return (
                  <li key={j} className="text-[12.5px] text-gray-700 leading-relaxed flex gap-2.5">
                    <span className="text-gray-400 font-semibold tabular-nums shrink-0 w-5">
                      {num}.
                    </span>
                    <span className="flex-1">{renderInline(rest, onOpenConcept)}</span>
                  </li>
                );
              })}
            </ol>
          );
        }
        return (
          <p key={i} className="text-[12.5px] text-gray-700 leading-relaxed">
            {lines.map((l, j) => (
              <span key={j}>
                {renderInline(l, onOpenConcept)}
                {j < lines.length - 1 && <br />}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}

/* Renders a single line, converting `code` and [[concept-id]] tokens.
   The token regex matches in order: backtick code spans, then [[id]]
   cross-links. Remaining text falls through as plain spans. */
function renderInline(text: string, onOpenConcept?: (id: string) => void) {
  const parts = text.split(/(`[^`]+`|\[\[[^\]]+\]\])/g);
  return parts.map((p, i) => {
    if (p.startsWith("`") && p.endsWith("`")) {
      return (
        <code key={i} className="font-mono text-[11px] bg-gray-100 text-gray-800 px-1 py-0.5 rounded">
          {p.slice(1, -1)}
        </code>
      );
    }
    if (p.startsWith("[[") && p.endsWith("]]")) {
      /* Supported: `[[concept-id]]` (label defaults to the concept's
         title) and `[[concept-id|Custom Label]]` (label overrides it).
         The pipe form is useful when the prose reads better with a
         different word than the concept title. */
      const raw = p.slice(2, -2).trim();
      const [id, customLabel] = raw.split("|").map((s) => s.trim());
      const target = conceptById.get(id);
      const label = customLabel || target?.title || id;
      if (!target || !onOpenConcept) {
        return <span key={i}>{label}</span>;
      }
      return (
        <button
          key={i}
          type="button"
          onClick={() => onOpenConcept(id)}
          className="inline-flex items-baseline gap-0.5 text-gray-900 underline decoration-gray-300 decoration-dotted underline-offset-[3px] hover:decoration-gray-700 hover:text-gray-900 transition-colors"
          title={target.summary}
        >
          {label}
          <span className="text-gray-400 text-[9px] translate-y-[-1px]">↗</span>
        </button>
      );
    }
    return <span key={i}>{p}</span>;
  });
}

/* ─── Helpers ─── */

function hexWithAlpha(hex: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  const ah = Math.round(a * 255).toString(16).padStart(2, "0");
  return `${hex}${ah}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Returns a compact "DD MMM" if `updatedAt` is within the freshness
    window, otherwise undefined. Called `Updated · 20 Apr` by the hero. */
function recentlyUpdated(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return undefined;
  const ageDays = (NOW_MS - t) / (1000 * 60 * 60 * 24);
  if (ageDays < 0 || ageDays > UPDATED_WINDOW_DAYS) return undefined;
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
