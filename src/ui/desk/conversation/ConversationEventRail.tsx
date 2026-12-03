"use client";

/* ═══ ConversationEventRail — vertical minimap of key events ═══
   Per brainstorm: "a timeline on the side scrolls fast through a
   conversation (a bit like Time Capsule) — click an event and the
   chat snaps to where the ticket was born."

   v1 scope (intentionally narrow):
     - Only ticket-birth events. A ticket is "born in this conversation"
       when its `createdFromMessageId` points at a message in this
       thread. Deterministic — no AI inference yet; that comes later
       for event types like "topic shift" or "reawakening".
     - Right-click a dot to hide it from this conversation's rail
       (per-user escape valve, stored in localStorage keyed by
       conversationId). A tiny counter at the bottom restores hidden
       dots.
     - Click scrolls to the source message and flash-highlights via
       the caller's `onJump` (reuses the existing "↷ source" handler
       in SingleStreamChat).

   Positioning:
     Each dot's vertical position in the rail is the same % of total
     content height as its source message. When a user scrolls to 50%
     of the chat, the matching dot sits at 50% of the rail. That's
     the minimap property — no dead reckoning, dots stay honest even
     as content grows.

   A faint "here" indicator shows where the scroll currently sits so
   the rail reads as a proper minimap, not just a list of anchors. */

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type RefObject,
} from "react";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { confirmDialog } from "@/ui/confirm";
import type { Message } from "@/data/conversations";

type RailEvent = {
  id: string;
  messageId: string;
  at: string;
  label: string;
  value?: string;
};

type ConversationEventRailProps = {
  scrollRef: RefObject<HTMLDivElement | null>;
  messages: Message[];
  conversationId: string;
  onJump: (messageId: string) => void;
  /* Under windowing an event's source message may be unmounted (outside the
     render slice), so getElementById returns null. This resolver returns the
     message's estimated content-space top (same coord as offsetTop) so the
     dot stays present + correctly placed. Optional — a fully-rendered stream
     (no windowing) never needs it. */
  resolveOffsetTop?: (messageId: string) => number | null;
};

const HIDDEN_KEY_PREFIX = "sprks.eventrail.hidden.";

export function ConversationEventRail({
  scrollRef,
  messages,
  conversationId,
  onJump,
  resolveOffsetTop,
}: ConversationEventRailProps) {
  const store = useDeskStore();

  /* Hidden-dot set per conversation, persisted in localStorage so a
     seller's "hide this AI-curated event" preference survives reload.
     Restore-all toggle at the bottom of the rail clears it. */
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(HIDDEN_KEY_PREFIX + conversationId);
      setHidden(raw ? new Set(JSON.parse(raw) as string[]) : new Set());
    } catch {
      setHidden(new Set());
    }
  }, [conversationId]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        HIDDEN_KEY_PREFIX + conversationId,
        JSON.stringify(Array.from(hidden)),
      );
    } catch {
      /* quota / SSR — swallow; hiding still works for this session */
    }
  }, [hidden, conversationId]);

  /* Collect ticket-birth events: deals whose createdFromMessageId
     points at a message in THIS conversation. */
  const events = useMemo<RailEvent[]>(() => {
    const msgIds = new Set(messages.map((m) => m.id));
    const out: RailEvent[] = [];
    for (const d of store.deals) {
      if (!d.createdFromMessageId) continue;
      if (!msgIds.has(d.createdFromMessageId)) continue;
      if (hidden.has(d.id)) continue;
      out.push({
        id: d.id,
        messageId: d.createdFromMessageId,
        at: d.createdAt,
        label: `${d.id} · ${d.title}`,
        value: d.value,
      });
    }
    out.sort((a, b) => a.at.localeCompare(b.at));
    return out;
  }, [store.deals, messages, hidden]);

  /* Measured vertical positions of each event (as % of scrollHeight).
     Recomputed whenever content layout changes — new messages, images
     loading, window resize. */
  const [positions, setPositions] = useState<Record<string, number>>({});
  const [scrollPct, setScrollPct] = useState(0);
  const [viewportPct, setViewportPct] = useState(100);

  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;

    const measure = () => {
      const total = scroll.scrollHeight;
      if (!total) return;
      const next: Record<string, number> = {};
      for (const e of events) {
        const el = document.getElementById(`msg-${e.messageId}`);
        /* offsetTop is relative to the nearest positioned ancestor.
           The scroll container's content coord system matches, as long
           as no intermediate ancestor is positioned. When the source is
           windowed out, fall back to the resolver's estimated top (same
           coord) so the dot never vanishes. */
        const top = el ? el.offsetTop : (resolveOffsetTop?.(e.messageId) ?? null);
        if (top == null) continue;
        next[e.id] = (top / total) * 100;
      }
      setPositions(next);
      const vh = scroll.clientHeight;
      setViewportPct((vh / total) * 100);
      setScrollPct((scroll.scrollTop / total) * 100);
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(scroll);
    const onScroll = () => {
      const total = scroll.scrollHeight || 1;
      setScrollPct((scroll.scrollTop / total) * 100);
    };
    scroll.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      ro.disconnect();
      scroll.removeEventListener("scroll", onScroll);
    };
  }, [events, scrollRef, messages.length, resolveOffsetTop]);

  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (events.length === 0 && hidden.size === 0) return null;

  return (
    <div
      className="relative w-4 shrink-0 border-l border-gray-100 bg-gray-50/60"
      aria-label="Conversation event rail"
    >
      {/* Current-scroll indicator — a faint band showing where the
          user is currently reading. Gives the rail a "minimap" feel
          rather than just a list of anchors. */}
      <div
        className="absolute left-0 right-0 bg-blue-100/70 border-y border-blue-200/80 pointer-events-none transition-all"
        style={{
          top: `${Math.max(0, scrollPct)}%`,
          height: `${Math.min(100, viewportPct)}%`,
        }}
      />

      {events.map((e, idx) => {
        const pct = positions[e.id];
        if (pct === undefined) return null;
        const clamped = Math.min(Math.max(pct, 0), 100);
        return (
          <button
            key={e.id}
            type="button"
            onClick={() => onJump(e.messageId)}
            onMouseEnter={() => setHoverIdx(idx)}
            onMouseLeave={() =>
              setHoverIdx((h) => (h === idx ? null : h))
            }
            onContextMenu={(ev) => {
              ev.preventDefault();
              confirmDialog({
                title: `Hide "${e.label}" from this rail?`,
                confirmLabel: "Hide",
                onConfirm: () => {
                  setHidden((prev) => {
                    const next = new Set(prev);
                    next.add(e.id);
                    return next;
                  });
                },
              });
            }}
            style={{ top: `${clamped}%` }}
            className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-gray-500 ring-2 ring-white hover:scale-150 transition-transform cursor-pointer"
            aria-label={`${e.label} — click to jump, right-click to hide`}
            title={`${e.label}${e.value ? ` · ${e.value}` : ""}`}
          />
        );
      })}

      {/* Hover card — anchored horizontally left of the rail so it
          doesn't overflow the Copilot rail when it's open. Clamped
          vertically so the top/bottom events don't spill off screen. */}
      {hoverIdx !== null && events[hoverIdx] && (() => {
        const e = events[hoverIdx];
        const pct = positions[e.id];
        if (pct === undefined) return null;
        const clamped = Math.min(Math.max(pct, 6), 94);
        return (
          <div
            className="absolute right-6 z-20 px-2.5 py-1.5 rounded-md border border-gray-200 bg-white shadow-md text-[10px] whitespace-nowrap pointer-events-none"
            style={{ top: `${clamped}%`, transform: "translateY(-50%)" }}
          >
            <div className="font-semibold text-gray-900">{e.label}</div>
            <div
              className="text-gray-500 mt-0.5 tabular-nums"
              suppressHydrationWarning
            >
              {new Date(e.at).toLocaleDateString("en-GB", {
                day: "2-digit",
                month: "short",
                year: "numeric",
              })}
              {e.value ? ` · ${e.value}` : ""}
            </div>
            <div className="text-[9px] text-gray-600 font-medium mt-0.5">
              Click to jump · right-click to hide
            </div>
          </div>
        );
      })()}

      {/* Restore-hidden toggle — appears only when at least one dot
          has been hidden. Keeps the escape valve visible so a user
          who hid a dot by mistake can get it back without digging. */}
      {hidden.size > 0 && (
        <button
          type="button"
          onClick={() => setHidden(new Set())}
          className="absolute bottom-1 left-0 right-0 text-[8px] font-semibold text-gray-400 hover:text-gray-700 text-center tabular-nums"
          title={`Restore ${hidden.size} hidden event${hidden.size === 1 ? "" : "s"}`}
        >
          +{hidden.size}
        </button>
      )}
    </div>
  );
}
