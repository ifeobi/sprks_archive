"use client";

/* ═══ ActivityTimeline — shared timeline renderer ═════════════════════
   Used in two places:
     - Inquiry detail Activity overlay → deal lifecycle for ONE Inquiry.
     - Contact card Activity tab         → relationship lifecycle
                                          (multiple Inquiries for one
                                          contact).

   Per the jobs-dissolution plan (2026-04-24): this component replaces
   the JobWorkbench timeline + the Job Activity tab. Both event sources
   (buildInquiryActivity / buildContactActivity) live in
   `./events.ts`; this file is just the display surface.

   Visual contract from the sketch:
     - Filter chip row at top (All / Stages / Docs / WOs / Shipments /
       Messages / After-sale). Multi-select.
     - Events grouped by calendar date, newest-first by default
       (toggle-able).
     - Each row: time column · dot · label · optional link.
     - Stage transitions get a thicker dot + a left-accent tone.
     - Rolled-up clusters (≥24h quiet) surface as subtle separators.
     - Deep-link icons (→) open linked objects via `onOpenLink`.
     - `groupByInquiry` mode wraps each inquiry's events in a
       collapsible block (Contact-card use case). */

import { useMemo, useState } from "react";
import { stageLabels } from "@/ui/tokens";
import type { ActivityEvent, ActivityEventKind } from "./events";
import { insertQuietGaps } from "./events";

type FilterKey = "all" | "stages" | "docs" | "wos" | "shipments" | "payments" | "messages" | "aftersale";

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: "all",       label: "All" },
  { key: "stages",    label: "Stages" },
  { key: "docs",      label: "Docs" },
  { key: "wos",       label: "WOs" },
  { key: "shipments", label: "Shipments" },
  { key: "payments",  label: "Money" },
  { key: "messages",  label: "Messages" },
  { key: "aftersale", label: "After-sale" },
];

function matchesFilter(ev: ActivityEvent, active: Set<FilterKey>): boolean {
  if (active.has("all") || active.size === 0) return true;
  const map: Record<ActivityEventKind, FilterKey | null> = {
    /* Stage bookends */
    "inquiry-opened":     "stages",
    "inquiry-closed":     "stages",
    "stage":              "stages",
    "stage-transition":   "stages",
    /* Capture */
    "inquiry-captured":   "stages",
    "requirements-logged": null, // always show
    "match-found":        null,
    "cert-sent":          "messages",
    "flag-raised":        null,
    /* Pricing */
    "pricing-decision":   null,
    "draft":              "docs",
    "draft-created":      "docs",
    "quote-sent":         "messages",
    "counter-received":   "messages",
    "counter-made":       "messages",
    "quote-expired":      "docs",
    /* Commitment */
    "doc-committed":      "docs",
    "committed":          "docs",
    "payment-partial":    "payments",
    "payment-received":   "payments",
    "payment":            "payments",
    /* Pre-shipment */
    "stone-pulled":       null,
    "paperwork-prepared": null,
    "insurance-arranged": null,
    "cad-shared":         "docs",
    "cad-approved":       "docs",
    /* Logistics */
    "shipment-created":   "shipments",
    "shipment":           "shipments",
    "pickup-confirmed":   "shipments",
    "transit-update":     "shipments",
    "customs-cleared":    "shipments",
    "delivery-confirmed": "shipments",
    /* Production */
    "wo-opened":          "wos",
    "wo":                 "wos",
    "wo-stage":           "wos",
    "wo-status":          "wos",
    "qc-passed":          "wos",
    "repair-before":      "wos",
    /* Closing */
    "final-payment":      "payments",
    "margin-booked":      "payments",
    /* Aftersale */
    "warranty-opens":     "aftersale",
    "warranty-clean":     "aftersale",
    "aftersale":          "aftersale",
    "memo-reminder":      "aftersale",
    "review-requested":   "aftersale",
    "review-received":    "aftersale",
    "repeat-nudge":       "aftersale",
    /* Internal */
    "owner-reassigned":   null,
    "note-added":         null,
    /* Special */
    "message-rollup":     "messages",
    "gap":                null, // gaps always visible as pacing hints
  };
  const k = map[ev.kind];
  if (k === null) return true;
  return active.has(k);
}

/* Tone → Tailwind classes. `dot` tints the circle; `text` sets the
   CSS `color` used by the pulsing keyframes (the animation reads
   `currentColor` for its box-shadow so it matches the dot tint). */
function toneClasses(tone: ActivityEvent["tone"]): { dot: string; text: string } {
  switch (tone) {
    case "emerald": return { dot: "bg-emerald-500", text: "text-emerald-500" };
    case "amber":   return { dot: "bg-amber-500",   text: "text-amber-500"   };
    case "red":     return { dot: "bg-red-500",     text: "text-red-500"     };
    case "blue":    return { dot: "bg-accent",    text: "text-accent-ink"    };
    case "orange":  return { dot: "bg-orange-500",  text: "text-orange-500"  };
    case "gray":
    default:        return { dot: "bg-gray-400",    text: "text-gray-400"    };
  }
}

/* Icon glyph per event kind. Glyphs intentionally minimal — the
   meaning comes from the dot color + the label; the glyph is just a
   subtle visual differentiator for scanability. */
function kindGlyph(kind: ActivityEventKind): string {
  switch (kind) {
    /* Stage / lifecycle bookends */
    case "inquiry-opened":
    case "inquiry-closed":
    case "stage":
    case "stage-transition":
      return "▲";
    /* Capture phase */
    case "inquiry-captured":     return "✦";
    case "requirements-logged":  return "≡";
    case "match-found":          return "◆";
    case "cert-sent":            return "✧";
    case "flag-raised":          return "!";
    /* Pricing phase */
    case "pricing-decision":     return "$";
    case "draft":
    case "draft-created":        return "○";
    case "quote-sent":           return "→";
    case "counter-received":
    case "counter-made":         return "↔";
    case "quote-expired":        return "✕";
    /* Commitment phase */
    case "doc-committed":
    case "committed":            return "●";
    case "payment-partial":
    case "payment-received":
    case "payment":              return "$";
    /* Pre-shipment phase */
    case "stone-pulled":         return "◆";
    case "paperwork-prepared":   return "≡";
    case "insurance-arranged":   return "♦";
    case "cad-shared":           return "✦";
    case "cad-approved":         return "✓";
    /* Logistics phase */
    case "shipment-created":
    case "shipment":             return "⇢";
    case "pickup-confirmed":     return "⇢";
    case "transit-update":       return "⇢";
    case "customs-cleared":      return "✓";
    case "delivery-confirmed":   return "✓";
    /* Production phase */
    case "wo-opened":
    case "wo":                   return "●";
    case "wo-stage":
    case "wo-status":            return "●";
    case "qc-passed":            return "✓";
    case "repair-before":        return "📷";
    /* Closing phase */
    case "final-payment":        return "$";
    case "margin-booked":        return "$";
    /* Aftersale phase */
    case "warranty-opens":
    case "warranty-clean":
    case "aftersale":            return "⚠";
    case "memo-reminder":        return "⚠";
    case "review-requested":     return "★";
    case "review-received":      return "★";
    case "repeat-nudge":         return "♻";
    /* Internal / audit */
    case "owner-reassigned":     return "↻";
    case "note-added":           return "✎";
    /* Special */
    case "message-rollup":       return "»";
    case "gap":                  return "┈";
  }
}

function fmtDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return iso;
  }
}

function fmtTime(iso: string): string {
  try {
    const d = new Date(iso);
    const h = d.getHours().toString().padStart(2, "0");
    const m = d.getMinutes().toString().padStart(2, "0");
    return `${h}:${m}`;
  } catch {
    return "—";
  }
}

function dateKey(iso: string): string {
  try {
    const d = new Date(iso);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  } catch {
    return iso;
  }
}

type Props = {
  events: ActivityEvent[];
  /** Contact-card mode: collapse each Inquiry's run of events into a
      collapsible block with a summary header. */
  groupByInquiry?: boolean;
  /** Click handler for deep-link chips (→). Receives the event's
      `link` field. Consumer routes to the right drawer / inquiry detail
      via the navigation context. */
  onOpenLink?: (link: NonNullable<ActivityEvent["link"]>) => void;
  /** Hide the filter chip row — used when a parent already renders
      its own filters (rare). */
  hideFilters?: boolean;
  /** Empty-state copy. Different in Inquiry vs. Contact view. */
  emptyCopy?: string;
};

export function ActivityTimeline({
  events,
  groupByInquiry,
  onOpenLink,
  hideFilters,
  emptyCopy,
}: Props) {
  const [filters, setFilters] = useState<Set<FilterKey>>(() => new Set(["all"]));
  const [newestFirst, setNewestFirst] = useState(true);

  const filtered = useMemo(() => {
    const base = events.filter((e) => matchesFilter(e, filters));
    const sorted = [...base].sort((a, b) =>
      newestFirst ? (a.at < b.at ? 1 : -1) : (a.at < b.at ? -1 : 1),
    );
    return insertQuietGaps(sorted);
  }, [events, filters, newestFirst]);

  function toggleFilter(k: FilterKey) {
    setFilters((prev) => {
      const next = new Set(prev);
      if (k === "all") return new Set(["all"]);
      if (next.has("all")) next.delete("all");
      if (next.has(k)) next.delete(k);
      else next.add(k);
      if (next.size === 0) next.add("all");
      return next;
    });
  }

  if (events.length === 0) {
    return (
      <div className="text-[11px] text-gray-400 py-8 text-center">
        {emptyCopy ?? "No activity yet."}
      </div>
    );
  }

  /* Identify the "latest" event so we can pulse its dot. When sorted
     newest-first the latest is index 0; when newest-last, the last
     non-gap event wins. Gaps never pulse — they're pacing markers. */
  const latestIndex = useMemo(() => {
    if (newestFirst) {
      return filtered.findIndex((e) => e.kind !== "gap");
    }
    for (let i = filtered.length - 1; i >= 0; i--) {
      if (filtered[i].kind !== "gap") return i;
    }
    return -1;
  }, [filtered, newestFirst]);

  return (
    <div className="text-[11px]">
      {/* Filter chips + sort toggle. Not sticky — sticky caused content
          beneath to slide under the bar when the surrounding drawer
          scrolled (the reported visual bug, 2026-04-24). The bar lives
          inline at the top of the pane; consumers can sticky it at the
          drawer level if they want. Bottom padding keeps the border
          from kissing the first event. */}
      {!hideFilters && (
        <div className="flex items-center gap-1 border-b border-gray-200 pb-2 mb-4">
          <div className="flex items-center gap-1 flex-wrap flex-1">
            {FILTERS.map((f) => {
              const on = filters.has(f.key);
              return (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => toggleFilter(f.key)}
                  className={`text-[10px] px-2 py-0.5 rounded border transition-colors ${
                    on
                      ? "bg-gray-900 text-white border-gray-900"
                      : "bg-white text-gray-600 border-gray-200 hover:border-gray-400"
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setNewestFirst((v) => !v)}
            className="text-[10px] px-2 py-0.5 rounded border border-gray-200 text-gray-600 hover:border-gray-400 whitespace-nowrap"
            title="Toggle sort order"
          >
            {newestFirst ? "Newest ↓" : "Oldest ↑"}
          </button>
        </div>
      )}

      {groupByInquiry ? (
        <GroupedByInquiry events={filtered} onOpenLink={onOpenLink} latestIndex={latestIndex} />
      ) : (
        <FlatTimeline events={filtered} onOpenLink={onOpenLink} latestIndex={latestIndex} />
      )}

      {/* Pulse keyframes — keeps the latest dot alive without a whole
          CSS file. Scoped with a unique class name so it doesn't collide
          with anything else. */}
      <style>{`
        @keyframes sprks-activity-pulse {
          0%,100% { box-shadow: 0 0 0 0 currentColor; opacity: 1; }
          50%     { box-shadow: 0 0 0 4px transparent; opacity: .6; }
        }
        .sprks-activity-pulse {
          animation: sprks-activity-pulse 1.8s ease-in-out infinite;
        }
      `}</style>
    </div>
  );
}

/* ─── Flat (single-Inquiry view) ─── */

function FlatTimeline({
  events,
  onOpenLink,
  latestIndex,
  excludeKinds,
}: {
  events: ActivityEvent[];
  onOpenLink?: Props["onOpenLink"];
  latestIndex: number;
  /** Optionally drop event kinds before rendering — used to render the
      lifecycle-only view of past Inquiries (no message rollups, since
      messages from years ago are noise inside a drawer expansion).
      Latest-index handling stays correct: the input `latestIndex` is
      still relative to the unfiltered list, so we re-resolve to the
      filtered position by tracking the original index of each event. */
  excludeKinds?: ActivityEvent["kind"][];
}) {
  const filteredEvents = excludeKinds && excludeKinds.length > 0
    ? events.filter((e) => !excludeKinds.includes(e.kind))
    : events;
  /* Re-map latestIndex to the filtered list. If the latest event was
     filtered out, find the next-latest visible event to pulse. */
  const filteredLatest = (() => {
    if (latestIndex < 0 || latestIndex >= events.length) return -1;
    const target = events[latestIndex];
    if (excludeKinds && excludeKinds.includes(target.kind)) {
      /* Walk in the original sort direction looking for the closest
         non-excluded event. We don't know the sort direction here so
         try forward first, then back. */
      for (let i = latestIndex + 1; i < events.length; i++) {
        if (!excludeKinds.includes(events[i].kind)) {
          return filteredEvents.indexOf(events[i]);
        }
      }
      for (let i = latestIndex - 1; i >= 0; i--) {
        if (!excludeKinds.includes(events[i].kind)) {
          return filteredEvents.indexOf(events[i]);
        }
      }
      return -1;
    }
    return filteredEvents.indexOf(target);
  })();
  /* Vertical rail runs from the first event-dot to the last. Positioned
     absolute inside a `relative` wrapper, 62px from the left (lands
     behind the dot column). Gray-200 so it reads as a quiet connector. */
  let lastDate = "";
  return (
    <div className="relative">
      {/* the rail itself — only renders when we have >1 event so a
          single-event timeline doesn't show a lonely line. */}
      {filteredEvents.length > 1 && (
        <div
          className="absolute top-2 bottom-2 w-px bg-gray-200"
          style={{ left: "62px" }}
          aria-hidden="true"
        />
      )}
      {filteredEvents.map((ev, i) => {
        const key = dateKey(ev.at);
        const showHeader = key !== lastDate && ev.kind !== "gap";
        lastDate = key;
        return (
          <div key={i}>
            {showHeader && (
              <div className="text-[9px] uppercase tracking-wide text-gray-400 pt-3 pb-1 pl-[76px]">
                {fmtDate(ev.at)}
              </div>
            )}
            <EventRow ev={ev} onOpenLink={onOpenLink} pulse={i === filteredLatest} />
          </div>
        );
      })}
    </div>
  );
}

/* ─── Grouped-by-Inquiry (Conversation view) ─── */

/* Layout philosophy (2026-04-24 critical pass):
   A "conversation" with a long-term contact accumulates many Inquiries
   over years. Showing all of them as equal-weight blocks makes the
   drawer scale badly — a 20-deal VIP would open to a wall of 20
   collapsed cards. Worse, deals are discrete stories, not a continuous
   chronology — interleaving 20 lifecycles doesn't form a narrative.

   Solution:
   - The MOST RECENT Inquiry (= "active") renders first, full-bleed,
     with messages + lifecycle events interleaved. This is what the
     user is working on today — zero clicks to see it.
   - Every other Inquiry collapses into an "Earlier engagements (N)"
     footer. Clicking the footer reveals one-line summaries; clicking
     a summary expands that Inquiry's lifecycle inline.
   - Past Inquiry expansions HIDE message rollups. Two-year-old chat
     transcripts inside a drawer are noise; the deal's lifecycle
     (stages / docs / WO / payment / shipment / delivery / aftersale)
     is what's actually useful. The full chat is still in the
     conversation scroll if anyone needs it.
*/

function GroupedByInquiry({
  events,
  onOpenLink,
  latestIndex,
}: {
  events: ActivityEvent[];
  onOpenLink?: Props["onOpenLink"];
  latestIndex: number;
}) {
  /* Partition events into blocks keyed by inquiryId, preserving order. */
  const blocks: Array<{ inquiryId: string; events: ActivityEvent[]; startIdx: number }> = [];
  events.forEach((ev, i) => {
    const id = ev.inquiryId ?? "—";
    const last = blocks[blocks.length - 1];
    if (last && last.inquiryId === id) last.events.push(ev);
    else blocks.push({ inquiryId: id, events: [ev], startIdx: i });
  });

  const [pastOpen, setPastOpen] = useState(false);
  const [expandedPast, setExpandedPast] = useState<Set<string>>(() => new Set());

  if (blocks.length === 0) return null;

  /* Active = the first block (events were sorted newest-first by the
     parent, so blocks[0] is the most recently-touched Inquiry).
     Everything else falls into "earlier engagements". */
  const activeBlock = blocks[0];
  const pastBlocks = blocks.slice(1);

  /* Translate global latestIndex into the active block's local index. */
  const activeLocalLatest =
    latestIndex >= activeBlock.startIdx && latestIndex < activeBlock.startIdx + activeBlock.events.length
      ? latestIndex - activeBlock.startIdx
      : -1;

  const activeOpener = activeBlock.events.find((e) => e.kind === "inquiry-opened");
  const activeHeader = activeOpener?.label ?? `Inquiry ${activeBlock.inquiryId}`;
  const activeDetail = activeOpener?.detail;

  function togglePastInquiry(id: string) {
    setExpandedPast((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="space-y-3">
      {/* ─── Active Inquiry — full-bleed timeline ─── */}
      <div className="border border-emerald-200 bg-emerald-50/20 rounded-md">
        <div className="px-3 py-2 border-b border-emerald-100 flex items-center gap-2">
          <span className="font-mono tabular-nums text-[10px] text-gray-500 shrink-0">
            {activeBlock.inquiryId}
          </span>
          <span className="text-[11px] font-medium text-gray-900 truncate flex-1">
            {activeHeader}
          </span>
          <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-200 uppercase tracking-wide shrink-0">
            Active
          </span>
          <span className="text-[10px] text-gray-400 tabular-nums shrink-0">
            {activeBlock.events.length}
          </span>
        </div>
        {activeDetail && (
          <div className="px-3 pt-2 -mb-1 text-[10px] text-gray-500">{activeDetail}</div>
        )}
        <div className="px-3 py-3">
          <FlatTimeline
            events={activeBlock.events}
            onOpenLink={onOpenLink}
            latestIndex={activeLocalLatest}
          />
        </div>
      </div>

      {/* ─── Earlier engagements footer ─── */}
      {pastBlocks.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setPastOpen((v) => !v)}
            className="w-full flex items-center gap-2 py-1.5 text-[10px] uppercase tracking-wider text-gray-500 hover:text-gray-700 border-t border-gray-200 pt-3"
          >
            <span>{pastOpen ? "▾" : "▸"}</span>
            <span className="font-semibold">Earlier engagements</span>
            <span className="text-gray-400 tabular-nums normal-case tracking-normal">
              ({pastBlocks.length})
            </span>
          </button>
          {pastOpen && (
            <div className="mt-2 space-y-1">
              {pastBlocks.map((b) => {
                const isOpen = expandedPast.has(b.inquiryId);
                const opener = b.events.find((e) => e.kind === "inquiry-opened");
                const header = opener?.label ?? `Inquiry ${b.inquiryId}`;
                const detail = opener?.detail;
                /* Last event tone hints at the deal's outcome (emerald
                   → won/delivered, gray → lost/closed, etc.). */
                const lastNonGap = [...b.events].reverse().find((e) => e.kind !== "gap");
                const outcomeTone = lastNonGap?.tone ?? "gray";
                const outcomeDate = lastNonGap ? fmtDate(lastNonGap.at) : "—";
                /* Lifecycle-only view: hide message rollups. */
                const lifecycleOnly: ActivityEvent["kind"][] = ["message-rollup"];
                return (
                  <div key={b.inquiryId} className="border border-gray-200 rounded">
                    <button
                      type="button"
                      onClick={() => togglePastInquiry(b.inquiryId)}
                      className="w-full text-left px-2.5 py-1.5 flex items-center gap-2 hover:bg-gray-50"
                    >
                      <span className="font-mono tabular-nums text-[10px] text-gray-500 shrink-0">
                        {b.inquiryId}
                      </span>
                      <span className="text-[11px] text-gray-700 truncate flex-1">{header}</span>
                      <span
                        className={`text-[9px] px-1.5 py-0.5 rounded border whitespace-nowrap shrink-0 ${
                          outcomeTone === "emerald"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : outcomeTone === "amber"
                              ? "bg-amber-50 text-amber-700 border-amber-200"
                              : outcomeTone === "red"
                                ? "bg-red-50 text-red-700 border-red-200"
                                : "bg-gray-50 text-gray-600 border-gray-200"
                        }`}
                      >
                        {outcomeDate}
                      </span>
                      <span className="text-[10px] text-gray-400 tabular-nums shrink-0">
                        {isOpen ? "▾" : "▸"}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="border-t border-gray-100 px-2.5 py-2">
                        {detail && (
                          <div className="text-[10px] text-gray-500 mb-2">{detail}</div>
                        )}
                        <FlatTimeline
                          events={b.events}
                          onOpenLink={onOpenLink}
                          latestIndex={-1}
                          excludeKinds={lifecycleOnly}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ─── Single event row ─── */

/* Row structure (column widths drive the rail-alignment math above):
     [ 12 time column — right-aligned tabular-nums ] [ 8 gap ]
     [ 3  dot centred on the rail at pixel 62       ] [ 8 gap ]
     [ rest — label + detail + optional link arrow ]
   The rail lives at left:62px (see FlatTimeline). The dot is a 12px
   circle with a white ring so it reads as sitting ON the rail rather
   than under it. The latest event gets an extra pulsing glow ring.

   2026-04-24 — added inline expansion. Click anywhere on the row →
   expands a detail panel below with author + full text + meta
   key/value pairs + attachments + an "Open in [section] →" button.
   Click again or click the arrow (→) to skip the expansion and
   navigate directly. */
function EventRow({
  ev,
  onOpenLink,
  pulse,
}: {
  ev: ActivityEvent;
  onOpenLink?: Props["onOpenLink"];
  pulse?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const { dot, text: textTone } = toneClasses(ev.tone);

  if (ev.kind === "gap") {
    return (
      <div className="flex items-center gap-2 py-1 text-[10px] text-gray-400">
        <span className="tabular-nums w-12 shrink-0 text-right">&nbsp;</span>
        <span className="w-3 shrink-0 text-center">┈</span>
        <span className="italic pl-2">{ev.label}</span>
      </div>
    );
  }

  const isStage =
    ev.kind === "stage" ||
    ev.kind === "stage-transition" ||
    ev.kind === "inquiry-opened" ||
    ev.kind === "inquiry-closed" ||
    ev.kind === "inquiry-captured";

  /* Audit events render muted — smaller dot tone, gray label. Used
     for owner reassignments, internal notes, etc. */
  const muted = !!ev.audit;
  const hasExpansion = !!(ev.author || ev.meta || ev.attachments || ev.link);

  return (
    <div>
      <div
        className={`relative flex items-start gap-2 py-1.5 ${hasExpansion ? "cursor-pointer hover:bg-gray-50/60 -mx-2 px-2 rounded" : ""}`}
        onClick={() => hasExpansion && setExpanded((v) => !v)}
      >
        <span className="tabular-nums text-[9px] text-gray-400 w-12 shrink-0 pt-[3px] text-right">
          {fmtTime(ev.at)}
        </span>
        {/* Dot — 12px solid circle sitting on the rail. White 2px ring
            so the rail reads as stopping at the dot edge, not passing
            through it. Pulsing ring on the latest event. Audit events
            shrink to 8px and lose the ring so they read as quieter. */}
        <span className="relative w-3 shrink-0 flex justify-center pt-[3px]">
          <span
            className={`relative rounded-full ${
              muted
                ? `w-2 h-2 ${dot} opacity-60 mt-0.5`
                : `w-3 h-3 ring-2 ring-white ${dot} ${pulse ? "sprks-activity-pulse " + textTone : ""}`
            }`}
            aria-hidden="true"
          />
        </span>
        <div className="min-w-0 flex-1 pl-1">
          <div className={`${isStage ? "font-medium" : ""} ${muted ? "text-gray-500" : "text-gray-900"} flex items-start gap-1 flex-wrap`}>
            <span>{ev.label}</span>
            {ev.link && onOpenLink && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenLink(ev.link!);
                }}
                className="text-[10px] text-gray-400 hover:text-gray-700"
                title={linkOpenLabel(ev.link)}
              >
                →
              </button>
            )}
          </div>
          {ev.detail && (
            <div className={`text-[10px] mt-0.5 ${muted ? "text-gray-400" : "text-gray-500"}`}>
              {ev.detail}
            </div>
          )}
        </div>
      </div>

      {expanded && hasExpansion && (
        <EventDetailPanel ev={ev} onOpenLink={onOpenLink} />
      )}
    </div>
  );
}

/* ─── Inline detail panel ─── */

/** Renders below an expanded EventRow. Shows author, full meta
 *  key/value pairs, attachments, and an "Open in [section]" button if
 *  the event carries a deep-link. Designed to fit in the same drawer
 *  width without horizontal scroll. */
function EventDetailPanel({
  ev,
  onOpenLink,
}: {
  ev: ActivityEvent;
  onOpenLink?: Props["onOpenLink"];
}) {
  const fullTime = (() => {
    try {
      const d = new Date(ev.at);
      /* Intl.DateTimeFormat, not the banned Date.toLocaleString — this is
         a timestamp, not a business number owned by useFormat(). Same
         options, identical output. */
      return new Intl.DateTimeFormat(undefined, {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(d);
    } catch {
      return ev.at;
    }
  })();

  return (
    <div className="ml-[76px] mr-1 mb-2 mt-1 bg-gray-50/70 border border-gray-200 rounded-md p-2.5 text-[10.5px]">
      {/* Header — exact timestamp + author */}
      <div className="flex items-baseline justify-between gap-2 pb-1.5 border-b border-gray-200">
        <span className="text-[10px] text-gray-500 tabular-nums">{fullTime}</span>
        {ev.author && (
          <span className="text-[10px] text-gray-600">
            <span className="text-gray-400">by</span>{" "}
            <span className="font-medium">{ev.author}</span>
          </span>
        )}
      </div>

      {/* Meta key/value grid */}
      {ev.meta && Object.keys(ev.meta).length > 0 && (
        <div className="grid grid-cols-[100px_1fr] gap-x-2 gap-y-1 pt-2">
          {Object.entries(ev.meta).map(([k, v]) => (
            <div key={k} className="contents">
              <span className="text-[10px] text-gray-400 uppercase tracking-wide">{k}</span>
              <span className="text-[10px] text-gray-900">{v}</span>
            </div>
          ))}
        </div>
      )}

      {/* Attachments */}
      {ev.attachments && ev.attachments.length > 0 && (
        <div className="pt-2 mt-2 border-t border-gray-200">
          <div className="text-[9px] uppercase tracking-wide text-gray-400 mb-1">
            Attachments ({ev.attachments.length})
          </div>
          <div className="space-y-1">
            {ev.attachments.map((a, i) => (
              <div key={i} className="flex items-center justify-between text-[10px] text-gray-700">
                <span className="truncate flex-1">📎 {a.name}</span>
                {a.size && <span className="text-gray-400 shrink-0 ml-2">{a.size}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Open-in button */}
      {ev.link && onOpenLink && ev.link.type !== "note" && ev.link.type !== "flag" && (
        <div className="pt-2 mt-2 border-t border-gray-200">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenLink(ev.link!);
            }}
            className="text-[10px] px-2 py-1 rounded border border-gray-300 bg-white hover:bg-gray-100 text-gray-700"
          >
            {linkOpenLabel(ev.link)} →
          </button>
        </div>
      )}
    </div>
  );
}

/** Human label for the Open-in button + the inline arrow tooltip. */
function linkOpenLabel(link: NonNullable<ActivityEvent["link"]>): string {
  switch (link.type) {
    case "doc":      return "Open in Documents";
    case "wo":       return "Open work order";
    case "inquiry":  return "Open Inquiry";
    case "thread":   return "Open conversation";
    case "journal":  return "Open in Accounting";
    case "stone":    return "Open stone";
    case "cert":     return "Open cert";
    case "tracking": return "Open carrier tracking";
    case "policy":   return "Open policy";
    case "note":     return "View note";
    case "flag":     return "View flag";
  }
}

/* ─── Stage-label sanity re-export ─── */
/* Exported so consumers that want to pre-compose a stage-header chip
   can use the same label map the timeline uses. */
export { stageLabels };
