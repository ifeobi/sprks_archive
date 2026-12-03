"use client";

/* ═══ MessageActions — the per-message hover cluster (Ben's v3, 2026-07-06) ═══
   ONE connected chip overlaid on the bubble's top-right corner, right-aligned
   with the bubble border: `↩ Reply | ☺ | ⌄`. Supersedes BOTH the v1 make-room
   lane (opened space above the message) and the v2 float-reflow corner chips
   (text wrapped around them) — Ben rejected new space AND the text fade; the
   chip simply covers its own footprint, WhatsApp-style, and nothing moves.

   Grammar (locked off the approved interactive mockup):
   - Reply    — labelled segment; quote-reply. On client bubbles it FORCES the
                CLIENT composer lane (the load-bearing guard: a reply fired
                while the composer sits in TEAM mode must never silently become
                an internal note). On team-comment bubbles the primary action
                anchors a TEAM reply instead — internal stays internal.
   - ☺ React  — WhatsApp reactions quick-bar. Only rendered when the message
                can REALLY take a reaction (real WhatsApp provider id — never
                email / internal / imported rows). Brief §3 eligibility gate.
   - ⌄ More   — dropdown menu; items are conditional per message ("if possible
                for this message"): Comment · Star · Copy text · Forward… ·
                Select messages · Delete comment (internal comments only).

   The cluster surface is FIXED dark hex (not var-flip): it overlays the
   fixed-violet outbound bubble and the var-flip white card alike, and must
   read on both in both themes. The dropdown menu is a normal page popover, so
   it DOES use the app's var-flip tokens. No `dark:` variants (CONTRACT INV-10).

   Narrow bubbles: the cluster measures itself against the bubble and degrades
   — full labels → icon-only segments → chevron-only (Reply/React move into
   the menu head) — so it never overhangs the bubble border. */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Message } from "@/data/conversations";

/* ─── Icon set — stroke grammar matches the app (1.6–1.8, round caps) ─── */
const ICONS = {
  reply: (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 4L3 8l4 4" />
      <path d="M3 8h7a4 4 0 0 1 4 4v1" />
    </svg>
  ),
  smile: (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" />
      <path d="M5.6 9.4a3.2 3.2 0 0 0 4.8 0" />
      <circle cx="6.1" cy="6.5" r=".55" fill="currentColor" stroke="none" />
      <circle cx="9.9" cy="6.5" r=".55" fill="currentColor" stroke="none" />
    </svg>
  ),
  chevron: (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
    </svg>
  ),
  comment: (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11.5 2.5l2 2L6 12l-3 1 1-3z" />
    </svg>
  ),
  star: (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" />
    </svg>
  ),
  starFilled: (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" />
    </svg>
  ),
  copy: (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 5.5v-2a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3.5V9A1.5 1.5 0 0 0 4 10.5h1.5" />
    </svg>
  ),
  forward: (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 4l4 4-4 4" />
      <path d="M13 8H6a4 4 0 0 0-4 4v1" />
    </svg>
  ),
  download: (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2.5v7M5 6.5l3 3 3-3M3 13h10" />
    </svg>
  ),
  select: (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" />
      <path d="M5.4 8l1.8 1.8 3.6-3.6" />
    </svg>
  ),
  trash: (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 4h11M6.5 4V2.8A.8.8 0 0 1 7.3 2h1.4a.8.8 0 0 1 .8.8V4m2.8 0l-.6 9a1.2 1.2 0 0 1-1.2 1.1H5.3A1.2 1.2 0 0 1 4.1 13l-.6-9" />
    </svg>
  ),
  /* Eye with a slash — "remove from my inbox" (hide from your own view). */
  eyeOff: (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.2 6.2a2.4 2.4 0 0 0 3.4 3.4M4.1 4.2C2.6 5.1 1.7 6.5 1.4 8c.9 2.7 3.4 4.4 6.6 4.4 1 0 1.9-.16 2.7-.46M6.6 3.7A6.9 6.9 0 0 1 8 3.6c3.2 0 5.7 1.7 6.6 4.4-.34 1-.95 1.9-1.8 2.6" />
      <path d="M2 2l12 12" />
    </svg>
  ),
  /* Four-point sparkle — matches the ✦ glyph the AI surfaces use. */
  sparkle: (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2.2c.5 2.6 1.4 3.9 4 4.4-2.6.5-3.5 1.8-4 4.4-.5-2.6-1.4-3.9-4-4.4 2.6-.5 3.5-1.8 4-4.4z" />
      <path d="M12.6 10.6c.25 1.15.7 1.75 1.9 2-1.2.25-1.65.85-1.9 2-.25-1.15-.7-1.75-1.9-2 1.2-.25 1.65-.85 1.9-2z" />
    </svg>
  ),
};

/* The reactions WhatsApp offers first — same six, then "+" opens more. */
export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;
/* Second ring behind the "+" — a compact, business-appropriate extension set
   (a full OS emoji picker is out of scope for v1; this covers the real range
   Ben's threads use). */
const MORE_REACTIONS = ["👌", "🔥", "💯", "🎉", "🤝", "💎", "✅", "❌", "⏳", "😍", "🙌", "😅"];

/* ─── Reaction eligibility (CONTRACT INV-4 / FORB-3) ───
   Only a REAL WhatsApp message — one the provider gave us an id for — can take
   a reaction. Email / internal / voice / imported rows without an id: never.
   The `whatsapp:` prefix is the worker's stamp for a provider-backed row (a
   synthetic fallback id embeds the phone + timestamp instead of a bare
   provider id, but still only exists on real WhatsApp traffic; reacting to it
   would fail at dispatch, so require the prefix AND a non-synthetic tail). */
export function canReactToMessage(message: Message): boolean {
  if (message.channel !== "whatsapp") return false;
  if (message.visibility === "team") return false;
  const ext = message.externalId ?? "";
  if (!ext.startsWith("whatsapp:")) return false;
  const providerId = ext.slice("whatsapp:".length);
  /* The parser's fallback id is `<phone>-<epoch-ms>` — a row we can't target
     with a Baileys react (no provider key). Real Baileys ids are upper-case
     alphanum, never digits-dash-digits. */
  if (/^\d{6,15}-\d{12,14}$/.test(providerId)) return false;
  return providerId.length >= 8;
}

/* ─── Revoke eligibility — "Delete for everyone on WhatsApp" (2026-07-15) ───
   A real delete-for-everyone only works on a message YOU sent, on WhatsApp,
   with a real provider id (same shape reactions need), and only while it's
   still inside WhatsApp's revoke window. We gate to a CONSERVATIVE 24h — well
   inside WhatsApp's real (~2-day) limit — so a revoke we offer reliably
   applies, keeping the resulting tombstone honest. Outside the window the
   option simply doesn't appear (no dead button, no silent-ignore). */
export const REVOKE_WINDOW_MS = 24 * 60 * 60 * 1000;
export function canRevokeOnWhatsApp(message: Message): boolean {
  if (message.direction !== "out") return false;
  if (message.channel !== "whatsapp") return false;
  const ext = message.externalId ?? "";
  if (!ext.startsWith("whatsapp:")) return false;
  const providerId = ext.slice("whatsapp:".length);
  if (/^\d{6,15}-\d{12,14}$/.test(providerId)) return false;
  if (providerId.length < 8) return false;
  const sentMs = new Date(message.createdAt).getTime();
  if (!Number.isFinite(sentMs)) return false;
  const age = Date.now() - sentMs;
  // Must be within the window AND not future-dated: a negative age (clock skew
  // or a bogus future timestamp) is not "recent" — fail closed.
  return age >= 0 && age <= REVOKE_WINDOW_MS;
}

export type MessageMenuItem = {
  key: string;
  label: string;
  icon: keyof typeof ICONS;
  tone?: "amber" | "red";
  /** Optional second line under the label (used by the Delete… confirm sheet
      to explain what each choice does, WhatsApp-style). */
  subtitle?: string;
  /** When present, picking this item does NOT close the menu — it swaps the
      popover to a compact confirm sub-view listing these options (+ a back
      arrow). This is how "Delete…" opens its two-choice sheet inline. */
  submenu?: MessageMenuItem[];
  onPick: () => void;
};

/* ─── Reaction badges — the WhatsApp pill on the bubble's bottom edge ───
   Grouped per emoji. HONEST states (CONTRACT FORB-2): a reaction the worker
   hasn't delivered yet renders dimmed + pulsing ("pending"), a failed one
   gets a red ring + the error in its tooltip — never a fake "sent". Clicking
   a badge that contains YOUR reaction removes it (WhatsApp toggle grammar). */
export type ReactionBadge = {
  emoji: string;
  count: number;
  /** The current operator's own reaction is inside this group. */
  mine: boolean;
  /** Mine exists but is still queued for the worker (not yet on WhatsApp). */
  pending: boolean;
  failed: boolean;
  error?: string | null;
};

export function ReactionBadges({
  badges,
  onRemoveMine,
}: {
  badges: ReactionBadge[];
  /** Remove the operator's own reaction (tap-your-badge toggle). */
  onRemoveMine?: () => void;
}) {
  if (badges.length === 0) return null;
  return (
    /* z-30: the pill hangs into the NEXT row's box — it must win hit-testing
       over that row's positioned bubble card or taps on it get swallowed. */
    <div className="absolute -bottom-2.5 left-2 z-30 flex items-center gap-0.5">
      {badges.map((b) => {
        const title = b.failed
          ? `Couldn't send this reaction${b.error ? ` — ${b.error}` : ""}`
          : b.pending
            ? "Sending your reaction…"
            : b.mine
              ? "Your reaction — click to remove"
              : "Their reaction";
        const clickable = b.mine && !!onRemoveMine;
        return (
          <button
            key={b.emoji}
            type="button"
            disabled={!clickable}
            onClick={clickable ? onRemoveMine : undefined}
            className={`inline-flex items-center gap-0.5 rounded-full border bg-white px-1.5 py-[1px] text-[11px] leading-[16px] shadow-sm ${
              b.failed
                ? "border-red-300 ring-1 ring-red-300"
                : b.mine
                  ? "border-gray-300"
                  : "border-gray-200"
            } ${b.pending ? "opacity-60 animate-pulse" : ""} ${
              clickable ? "cursor-pointer hover:bg-gray-50" : "cursor-default"
            }`}
            title={title}
            aria-label={title}
          >
            <span aria-hidden>{b.emoji}</span>
            {b.count > 1 && (
              <span className="text-[9px] text-gray-500 tabular-nums">{b.count}</span>
            )}
            {b.failed && <span className="text-[9px] text-red-600 font-semibold">!</span>}
          </button>
        );
      })}
    </div>
  );
}

/* ─── The one-chip hover cluster ─── */
export function HoverActionCluster({
  revealClass,
  anchorClass = "top-1 right-1",
  onReply,
  replyLabel = "Reply",
  replyTitle = "Reply to this message",
  canReact = false,
  onPickReaction,
  currentReaction,
  menuItems,
}: {
  /** Group-scoped reveal (Tailwind needs the literal class at the call site),
      e.g. "group-hover/bubble:opacity-100 group-hover/bubble:pointer-events-auto". */
  revealClass: string;
  /** Corner anchor (literal Tailwind at the call site). Media-topped bubbles
      (thin photo cards, albums) pass a left-shifted anchor so the cluster
      never covers the media tile's own ⤢ expand badge, which lives at the
      same top-right corner (Codex review-gate 2026-07-27). */
  anchorClass?: string;
  onReply?: () => void;
  replyLabel?: string;
  replyTitle?: string;
  /** Reaction eligibility — precomputed by the caller via canReactToMessage. */
  canReact?: boolean;
  /** Send (or replace) the operator's reaction. Empty string = remove. */
  onPickReaction?: (emoji: string) => void;
  /** The operator's own live reaction on this message (drives the remove hint). */
  currentReaction?: string | null;
  menuItems: MessageMenuItem[];
}) {
  const clusterRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reactOpen, setReactOpen] = useState(false);
  const [moreEmoji, setMoreEmoji] = useState(false);
  /* When set, the ⌄ popover shows a compact confirm sub-view (e.g. the
     Delete… two-choice sheet) instead of the main list. Cleared on close. */
  const [submenu, setSubmenu] = useState<MessageMenuItem[] | null>(null);
  /* Popovers flip when the pane runs out of room: a menu on the LAST message
     would otherwise open under the composer, which paints over it and eats
     the clicks (found live: bottom-message menu items were unclickable). */
  const [menuUp, setMenuUp] = useState(false);
  const [barDown, setBarDown] = useState(false);
  const paneEdges = () => {
    let el: HTMLElement | null = clusterRef.current;
    while (el) {
      const oy = window.getComputedStyle(el).overflowY;
      if (oy === "auto" || oy === "scroll") {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      }
      el = el.parentElement;
    }
    return { top: 0, bottom: window.innerHeight };
  };
  /* Degrade: 0 = full labels · 1 = icon-only segments · 2 = chevron-only. */
  const [collapse, setCollapse] = useState(0);

  /* Measure against the bubble (the offsetParent — the relative card) and
     degrade until the cluster fits inside the bubble border. The cluster is
     opacity-hidden but always laid out, so widths are real on mount. */
  useLayoutEffect(() => {
    const el = clusterRef.current;
    if (!el) return;
    const parent = el.offsetParent as HTMLElement | null;
    if (!parent) return;
    const measure = () => {
      setCollapse(0);
      /* Two RAF passes: apply stage 0, re-measure, tighten. */
      requestAnimationFrame(() => {
        const p = parent.clientWidth;
        if (el.scrollWidth + 10 > p) {
          setCollapse(1);
          requestAnimationFrame(() => {
            if (el.scrollWidth + 10 > p) setCollapse(2);
          });
        }
      });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
    /* Re-measure when the action set changes shape. */
  }, [onReply, canReact, menuItems.length]);

  const closeAll = useCallback(() => {
    setMenuOpen(false);
    setReactOpen(false);
    setMoreEmoji(false);
    setSubmenu(null);
  }, []);

  /* Escape closes any open popover. */
  useEffect(() => {
    if (!menuOpen && !reactOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAll();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen, reactOpen, closeAll]);

  if (!onReply && !canReact && menuItems.length === 0) return null;

  const anyOpen = menuOpen || reactOpen;
  const chevronOnly = collapse === 2;
  const iconsOnly = collapse >= 1;

  /* Chevron-only bubbles move Reply / React into the menu head so nothing
     is lost on a tiny "ok" bubble. */
  const effectiveMenu: MessageMenuItem[] = chevronOnly
    ? [
        ...(onReply
          ? [{ key: "reply", label: replyLabel, icon: "reply" as const, onPick: onReply }]
          : []),
        ...(canReact && onPickReaction
          ? [
              {
                key: "react",
                label: "React",
                icon: "smile" as const,
                onPick: () => {
                  setMenuOpen(false);
                  setReactOpen(true);
                },
              },
            ]
          : []),
        ...menuItems,
      ]
    : menuItems;

  const segment =
    "inline-flex items-center gap-1 h-5 px-1.5 text-[11px] font-semibold text-[#ffffff] hover:bg-[rgba(75,85,99,0.55)] cursor-pointer border-0 bg-transparent";

  return (
    <div
      ref={clusterRef}
      className={`absolute ${anchorClass} flex items-stretch rounded-[7px] border border-[rgba(255,255,255,0.16)] bg-[rgba(17,24,39,0.94)] shadow-[0_2px_8px_rgba(0,0,0,0.45)] transition-opacity duration-150 ${
        /* Open: lift the WHOLE cluster (its backdrop + menu live inside this
           stacking context) above the z-30 reaction pills, so click-away
           really covers them and a menu never loses clicks to a pill.
           Closed: z-20 — under the pills (z-30), whose taps must win over a
           NEIGHBOUR bubble's hovered cluster. Both reviewers converged here. */
        anyOpen ? "z-40" : "z-20"
      } ${
        anyOpen ? "opacity-100 pointer-events-auto" : `opacity-0 pointer-events-none ${revealClass}`
      }`}
      /* Keep bubble-level click handlers (attachment open etc.) untouched. */
      onClick={(e) => e.stopPropagation()}
    >
      {!chevronOnly && onReply && (
        <button
          type="button"
          onClick={() => {
            closeAll();
            onReply();
          }}
          className={`${segment} rounded-l-[6px]`}
          title={replyTitle}
          aria-label={replyTitle}
        >
          {ICONS.reply}
          {!iconsOnly && <span>{replyLabel}</span>}
        </button>
      )}
      {!chevronOnly && canReact && onPickReaction && (
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            setMoreEmoji(false);
            if (!reactOpen) {
              const r = clusterRef.current?.getBoundingClientRect();
              setBarDown(!!r && r.top - 48 < paneEdges().top + 4);
            }
            setReactOpen((v) => !v);
          }}
          className={`${segment} border-l border-[rgba(255,255,255,0.13)] ${!onReply ? "rounded-l-[6px]" : ""}`}
          title={currentReaction ? `React (you reacted ${currentReaction})` : "React"}
          aria-label="React to this message"
          aria-expanded={reactOpen}
        >
          {ICONS.smile}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          setReactOpen(false);
          setMoreEmoji(false);
          setSubmenu(null); // always (re)open on the main list
          if (!menuOpen) {
            const r = clusterRef.current?.getBoundingClientRect();
            const est = effectiveMenu.length * 30 + 14;
            setMenuUp(!!r && r.bottom + est > paneEdges().bottom - 8);
          }
          setMenuOpen((v) => !v);
        }}
        className={`${segment} rounded-r-[6px] ${chevronOnly ? "rounded-l-[6px]" : "border-l border-[rgba(255,255,255,0.13)]"}`}
        title="More actions"
        aria-label="More actions"
        aria-expanded={menuOpen}
        aria-haspopup="menu"
      >
        {ICONS.chevron}
      </button>

      {/* Click-away backdrop for either popover. */}
      {anyOpen && (
        <div
          className="fixed inset-0 z-[29] cursor-default"
          aria-hidden="true"
          onClick={closeAll}
        />
      )}

      {/* ─── Reactions quick-bar (WhatsApp grammar: 6 + "+") ─── */}
      {reactOpen && onPickReaction && (
        <div
          className={`absolute right-0 z-30 flex items-center gap-0.5 rounded-full border border-gray-200 bg-white px-2 py-1 shadow-lg ${
            barDown ? "top-7" : "-top-11"
          }`}
        >
          {(moreEmoji ? MORE_REACTIONS : [...QUICK_REACTIONS]).map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => {
                closeAll();
                /* Tapping your current emoji again removes it — WhatsApp's
                   own toggle grammar. */
                onPickReaction(currentReaction === e ? "" : e);
              }}
              className={`text-[19px] leading-none p-0.5 rounded-full transition-transform hover:scale-125 hover:-translate-y-0.5 ${
                currentReaction === e ? "bg-gray-100 ring-1 ring-accent-ring" : ""
              }`}
              title={currentReaction === e ? "Remove your reaction" : `React ${e}`}
              aria-label={currentReaction === e ? "Remove your reaction" : `React ${e}`}
            >
              {e}
            </button>
          ))}
          {!moreEmoji ? (
            <button
              type="button"
              onClick={() => setMoreEmoji(true)}
              className="w-6 h-6 rounded-full bg-gray-100 text-gray-500 text-[14px] leading-none flex items-center justify-center hover:bg-gray-200"
              title="More emoji"
              aria-label="More emoji"
            >
              +
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setMoreEmoji(false)}
              className="w-6 h-6 rounded-full bg-gray-100 text-gray-500 text-[12px] leading-none flex items-center justify-center hover:bg-gray-200"
              title="Back"
              aria-label="Back to quick reactions"
            >
              ‹
            </button>
          )}
        </div>
      )}

      {/* ─── The ⌄ menu — app-token popover (var-flips with the theme) ─── */}
      {menuOpen && effectiveMenu.length > 0 && (
        <div
          role="menu"
          className={`absolute right-0 z-30 rounded-lg border border-gray-200 bg-white p-1 shadow-xl flex flex-col ${
            submenu ? "min-w-[248px]" : "min-w-[172px]"
          } ${menuUp ? "bottom-6" : "top-6"}`}
        >
          {submenu && (
            <button
              type="button"
              onClick={() => setSubmenu(null)}
              className="flex items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11px] font-medium text-gray-500 hover:bg-gray-50"
            >
              <span aria-hidden className="text-[13px] leading-none">‹</span> Back
            </button>
          )}
          {(submenu ?? effectiveMenu).map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              onClick={() => {
                if (item.submenu && item.submenu.length > 0) {
                  setSubmenu(item.submenu);
                  return;
                }
                closeAll();
                item.onPick();
              }}
              className={`flex items-start gap-2 rounded-md px-2 py-1.5 text-left text-[12px] font-medium hover:bg-gray-50 ${
                item.tone === "red"
                  ? "text-red-600"
                  : item.tone === "amber"
                    ? "text-amber-700"
                    : "text-gray-700"
              }`}
            >
              <span className="shrink-0 mt-[1px]">{ICONS[item.icon]}</span>
              <span className="min-w-0">
                <span className="flex items-center gap-1">
                  {item.label}
                  {item.submenu && item.submenu.length > 0 && (
                    <span aria-hidden className="text-gray-400 text-[13px] leading-none">›</span>
                  )}
                </span>
                {item.subtitle && (
                  <span className="block text-[10.5px] font-normal leading-snug text-gray-400 mt-0.5">
                    {item.subtitle}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
