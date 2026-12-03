"use client";

/* ═══ LiveBand — the one row that says somebody is waiting RIGHT NOW ═══════════
   Phase 2 of briefs/live-attention-band.md (Option A, locked). A 44px full-width
   row at the very top of the chrome, above every drawer (z-250), on every layout.

   IT IS A THIN RENDERER. Everything it shows comes from public.live_events via
   useLiveEvents — a durable queue, re-read on wake, never a replayed broadcast.
   The band itself decides only three things: who may SEE an event yet
   (liveEventVisibility, owner-first), which one is the PRIMARY one
   (liveEventPriority, calls before chats then oldest), and what the clocks read
   this second. Every action it offers is the real one: Answer runs the caller
   card's own answer, Decline runs its decline, Take it claims the chat and lands
   the operator in the thread. A dead button here would be a bug (SECTION-BUILD-
   STANDARD), and a button that reported success it had not earned would be worse.

   IT RENDERS NOTHING WHEN NOTHING IS LIVE. No wrapper, no style block, no
   layout row — with an empty queue the app is byte-identical to what it was
   before this file existed.

   ACK ONLY SHRINKS. There is deliberately no dismiss: while a real person is
   holding a line, the most the operator can do is acknowledge them and let the
   band collapse to a small pill that keeps counting. A new event, or a change of
   state on one already waved away, brings the band straight back (liveAckStore).

   Dark mode is the house var-flip, scoped under `.sprks-root.dark` in this
   component's own style block — no Tailwind `dark:` variants anywhere (FORB-3). */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useCurrentOperatorId } from "@/lib/auth/useCurrentOperatorId";
import { useAllUsers } from "@/data/usersHooks";
import { lineForDialed, lineForExt } from "@/data/phone-lines";
import { useLiveEvents } from "@/logic/live/useLiveEvents";
import { isEventVisibleTo, liveEventPriority } from "@/logic/live/liveEventVisibility";
import {
  ackAllEvents,
  clearAcks,
  isAcked,
  readAcks,
  subscribeAcks,
  type LiveAckMap,
} from "@/logic/live/liveAckStore";
import { playLivechatChime, shouldChimeForConversation } from "@/logic/desk/livechatAlerts";
import { useLiveBandMotion, LIVE_BAND_HEIGHT_PX } from "@/ui/chrome/useLiveBandMotion";
import { useLiveCallActions } from "@/ui/chrome/useCallActions";
import type { LiveEvent } from "@/lib/supabase/liveEventsRepo";

/** A chat that has waited this long without being claimed earns ONE more chime
 *  (B5 tail). Also the first colour step of the waiting clock. */
const SECOND_PING_MS = 60_000;
/** The waiting clock turns red here — roughly the point a website visitor
 *  decides nobody is coming. */
const CLOCK_RED_MS = 120_000;

/* ─── glyphs (the mockup's, verbatim) ─────────────────────────────────────── */

function PhoneGlyph({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
    </svg>
  );
}

function ChatGlyph({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}

function ChevronUpGlyph() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 15l-6-6-6 6" />
    </svg>
  );
}

/* ─── pure helpers ────────────────────────────────────────────────────────── */

/** M:SS since `startedAt`. The clock is DB-stamped (INV-2) and re-derived every
 *  tick — never accumulated locally, so a sleeping tab wakes up correct. */
function elapsedLabel(startedAt: string | null, nowMs: number): string {
  const start = startedAt ? Date.parse(startedAt) : Number.NaN;
  if (!Number.isFinite(start)) return "0:00";
  const secs = Math.max(0, Math.floor((nowMs - start) / 1000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

function elapsedMs(startedAt: string | null, nowMs: number): number {
  const start = startedAt ? Date.parse(startedAt) : Number.NaN;
  if (!Number.isFinite(start)) return 0;
  return Math.max(0, nowMs - start);
}

/** Neutral → amber → red as the wait grows. The number only; the sentence
 *  around it stays calm. */
function waitTone(waitedMs: number): "neutral" | "amber" | "red" {
  if (waitedMs >= CLOCK_RED_MS) return "red";
  if (waitedMs >= SECOND_PING_MS) return "amber";
  return "neutral";
}

function lineLabelFor(event: LiveEvent): string {
  const ext = event.lineExt ?? "";
  const line = lineForExt(ext) ?? lineForDialed(ext);
  return line?.label ?? "Unknown";
}

function callerLabel(event: LiveEvent): string {
  return event.fromLabel && event.fromLabel.trim() !== "" ? event.fromLabel : "Unknown caller";
}

function visitorLabel(event: LiveEvent): string {
  return event.fromLabel && event.fromLabel.trim() !== "" ? event.fromLabel : "Website visitor";
}

/* ─── the band ────────────────────────────────────────────────────────────── */

export function LiveBand({ rootRef }: { rootRef: RefObject<HTMLDivElement | null> }) {
  const { events, claim, refresh } = useLiveEvents();
  const operatorId = useCurrentOperatorId();
  const roster = useAllUsers();
  const { answerCall, declineCall, takeChat } = useLiveCallActions({ claim, refresh });

  /* ONE second-hand for the whole band: it re-evaluates owner-first visibility
     (an event escalates at a wall-clock instant) and redraws every clock. It
     does not run at all while the queue is empty — an idle SPRKS must cost
     nothing. */
  const [nowMs, setNowMs] = useState(() => Date.now());
  const hasOpen = events.length > 0;
  useEffect(() => {
    if (!hasOpen) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasOpen]);

  /* Ack state. Empty on the server and on the first client render so hydration
     agrees; the effect reads the real store immediately after. */
  const [ackMap, setAckMap] = useState<LiveAckMap>({});
  useEffect(() => {
    setAckMap(readAcks());
    return subscribeAcks(() => setAckMap(readAcks()));
  }, []);

  const visible = useMemo(
    () =>
      events
        .filter((e) => e.state !== "ended" && isEventVisibleTo(e, operatorId, nowMs))
        .sort(liveEventPriority),
    [events, operatorId, nowMs],
  );

  const allAcked = visible.length > 0 && visible.every((e) => isAcked(ackMap, e));
  const bandActive = visible.length > 0 && !allAcked;
  const { phase, mounted, bandClass } = useLiveBandMotion(bandActive, rootRef);

  /* ── the second chime (B5 tail) ─────────────────────────────────────────
     A chat nobody has taken after a minute earns ONE more nudge. Two guards
     make it honest: this tab must have WATCHED it cross the minute (so a tab
     opened into a long-running wait never chimes for history), and the shared
     per-conversation window decides which of several open tabs actually makes
     the sound. The chime itself already respects mute and quiet hours. */
  const firstSeenAgeRef = useRef<Map<string, number>>(new Map());
  const pingedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const liveIds = new Set(visible.map((e) => e.id));
    for (const id of firstSeenAgeRef.current.keys()) {
      if (!liveIds.has(id)) firstSeenAgeRef.current.delete(id);
    }
    for (const id of pingedRef.current) {
      if (!liveIds.has(id)) pingedRef.current.delete(id);
    }
    for (const e of visible) {
      if (e.kind !== "chat") continue;
      const age = elapsedMs(e.startedAt, nowMs);
      if (!firstSeenAgeRef.current.has(e.id)) firstSeenAgeRef.current.set(e.id, age);
      if (pingedRef.current.has(e.id)) continue;
      if (e.state === "claimed") continue;
      if (isAcked(ackMap, e)) continue;
      if (age < SECOND_PING_MS) continue;
      if ((firstSeenAgeRef.current.get(e.id) ?? age) >= SECOND_PING_MS) continue;
      pingedRef.current.add(e.id);
      if (shouldChimeForConversation(e.conversationId ?? e.id, nowMs)) playLivechatChime();
    }
  }, [visible, nowMs, ackMap]);

  /* ── the shrink / expand affordance ─────────────────────────────────────── */
  const shrink = useCallback(() => {
    ackAllEvents(visible, visible.map((e) => e.id));
  }, [visible]);

  /* The last set the band actually painted — see the exit note further down. */
  const lastShownRef = useRef<LiveEvent[]>([]);

  /* ── overflow list ──────────────────────────────────────────────────────── */
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [moreOpen]);
  useEffect(() => {
    if (!bandActive) setMoreOpen(false);
  }, [bandActive]);

  /* ── acting ─────────────────────────────────────────────────────────────── */
  const [pendingId, setPendingId] = useState<string | null>(null);
  const run = useCallback(async (id: string, action: () => Promise<unknown>) => {
    setPendingId(id);
    try {
      await action();
    } finally {
      setPendingId(null);
    }
  }, []);

  const nameOf = useCallback(
    (userId: string | null): string => {
      if (!userId) return "a teammate";
      if (operatorId && userId === operatorId) return "you";
      return roster.find((u) => u.id === userId)?.name ?? "a teammate";
    },
    [roster, operatorId],
  );

  /* Nothing live and nothing leaving → render literally nothing. */
  if (visible.length === 0 && phase === "closed") return null;

  /* THE ROW MUST SURVIVE ITS OWN EXIT. The last event can end on any frame, and
     the 400ms glide-out moves the app root, not the band: if the row unmounted
     the instant the queue emptied, the app would slide 44px UP with nothing
     above it and leave a strip of blank at the bottom. So the last painted set
     is retained for exactly as long as the motion lasts, and goes the moment
     the phase reaches `closed` (the early return above). */
  const retained = lastShownRef.current;
  if (visible.length > 0) lastShownRef.current = visible;
  const shown = visible.length > 0 ? visible : retained;
  /* A retained row is a ghost of something already over — it may be looked at
     while it fades, never clicked. */
  const inert = visible.length === 0;

  const primary = shown[0];
  const secondaryChat =
    primary && primary.kind === "call" ? shown.find((e) => e.kind === "chat") ?? null : null;
  const shownOnDesktop = new Set<string>([primary?.id, secondaryChat?.id].filter(Boolean) as string[]);
  const overflowDesktop = shown.filter((e) => !shownOnDesktop.has(e.id)).length;
  /* On a phone the right-hand chat pill is hidden, so its event is one of the
     ones the +N chip has to account for — otherwise the count would lie. */
  const overflowMobile = Math.max(0, shown.length - 1);

  const pillTone = visible.some((e) => e.kind === "call") ? "" : " amber";
  const oldest = visible.reduce<LiveEvent | null>(
    (acc, e) => (acc === null ? e : elapsedMs(e.startedAt, nowMs) > elapsedMs(acc.startedAt, nowMs) ? e : acc),
    null,
  );

  return (
    <>
      <style>{`
.live-band{background:#fee2e2;border-bottom:1px solid #fecaca;color:#991b1b}
.live-band.entered{background:#fef2f2;transition:background 700ms ease 300ms}
.sprks-root.dark .live-band{background:#450a0a;border-bottom-color:#7f1d1d;color:#fecaca}
.sprks-root.dark .live-band.entered{background:#2f0a0a}
.live-title{color:#991b1b}
.sprks-root.dark .live-title{color:#fecaca}
.live-meta{color:#b91c1c}
.sprks-root.dark .live-meta{color:#fca5a5}
.live-quiet{color:#9f1239}
.sprks-root.dark .live-quiet{color:#fda4af}
.live-glyph{color:#b91c1c}
.sprks-root.dark .live-glyph{color:#fca5a5}
.live-pulse{width:8px;height:8px;border-radius:50%;background:#dc2626;flex:none;animation:liveBandPulse 1.1s ease-in-out infinite}
.live-pulse.amber{background:#d97706}
@keyframes liveBandPulse{0%,100%{opacity:1}50%{opacity:.25}}
.live-mini{display:inline-flex;align-items:center;gap:5px;padding:4px 11px;border-radius:6px;font-size:12px;font-weight:500;border:1px solid;line-height:1.2;white-space:nowrap;font-family:inherit;cursor:pointer}
.live-mini:disabled{opacity:.55;cursor:default}
.live-mini.em{background:#ecfdf5;border-color:#a7f3d0;color:#047857}
.live-mini.rd{background:#fef2f2;border-color:#fecaca;color:#b91c1c}
.live-mini.am{background:#fffbeb;border-color:#fde68a;color:#b45309}
.live-mini.gy{background:#ffffff;border-color:#e5e7eb;color:#374151}
.sprks-root.dark .live-mini.em{background:#052e23;border-color:#047857;color:#6ee7b7}
.sprks-root.dark .live-mini.rd{background:#450a0a;border-color:#7f1d1d;color:#fca5a5}
.sprks-root.dark .live-mini.am{background:#451a03;border-color:#78350f;color:#fcd34d}
.sprks-root.dark .live-mini.gy{background:#111827;border-color:#374151;color:#d1d5db}
.live-chip{display:inline-flex;align-items:center;gap:7px;background:#fffbeb;border:1px solid #fde68a;border-radius:6px;padding:4px 10px;color:#b45309}
.sprks-root.dark .live-chip{background:#451a03;border-color:#78350f;color:#fcd34d}
.live-clock.neutral{color:#6b7280}
.live-clock.amber{color:#b45309}
.live-clock.red{color:#b91c1c}
.sprks-root.dark .live-clock.neutral{color:#9ca3af}
.sprks-root.dark .live-clock.amber{color:#fcd34d}
.sprks-root.dark .live-clock.red{color:#fca5a5}
.live-shrink{display:inline-flex;align-items:center;justify-content:center;color:#9ca3af;border-radius:4px;padding:2px}
.live-shrink:hover{color:#6b7280}
.sprks-root.dark .live-shrink{color:#6b7280}
.sprks-root.dark .live-shrink:hover{color:#9ca3af}
.live-more{background:#ffffff;border:1px solid #e5e7eb;border-radius:6px;box-shadow:0 8px 24px rgba(15,23,42,.12)}
.sprks-root.dark .live-more{background:#0f172a;border-color:#374151;box-shadow:0 8px 24px rgba(0,0,0,.5)}
.live-more-row{color:#374151;border-top:1px solid #f3f4f6}
.live-more-row:first-child{border-top:0}
.sprks-root.dark .live-more-row{color:#e5e7eb;border-top-color:#1f2937}
.live-pill{background:#fee2e2;border:1px solid #fecaca;color:#991b1b}
.live-pill.amber{background:#fffbeb;border-color:#fde68a;color:#b45309}
.sprks-root.dark .live-pill{background:#450a0a;border-color:#7f1d1d;color:#fecaca}
.sprks-root.dark .live-pill.amber{background:#451a03;border-color:#78350f;color:#fcd34d}
.live-bc{opacity:0;transform:translateY(-7px)}
.live-band.entered .live-bc{opacity:1;transform:none;transition:opacity 340ms ease,transform 380ms cubic-bezier(0.22,1,0.36,1)}
.live-band.entered .live-bc.d1{transition-delay:140ms}
.live-band.entered .live-bc.d2{transition-delay:230ms}
.live-band.leaving .live-bc{opacity:0;transition:opacity 200ms ease}
@media (prefers-reduced-motion: reduce){
.live-band .live-bc{opacity:1;transform:none;transition:none}
.live-band.entered{transition:none}
.live-pulse{animation:none}
}
`}</style>

      {mounted && primary && (
        <div
          className={`live-band${bandClass}${
            inert ? " pointer-events-none" : ""
          } relative z-[250] shrink-0 flex items-center gap-2.5 px-4 overflow-visible`}
          style={{ height: LIVE_BAND_HEIGHT_PX }}
          role="region"
          aria-label="Live attention"
        >
          {/* ── who is waiting ── */}
          <span className="live-bc flex items-center gap-2.5 min-w-0">
            <span className={`live-pulse${primary.kind === "chat" ? " amber" : ""}`} />
            <span className={`flex shrink-0 ${primary.kind === "chat" ? "text-[#b45309]" : "live-glyph"}`}>
              {primary.kind === "call" ? <PhoneGlyph /> : <ChatGlyph />}
            </span>
            <span className="live-title text-[13px] font-semibold whitespace-nowrap truncate min-w-0">
              {primary.kind === "call"
                ? `Incoming call — ${callerLabel(primary)}`
                : `Live chat — ${visitorLabel(primary)}`}
            </span>
            {/* Meta is the first thing to go on a phone — the name and the two
                actions are what a 375px screen has room for. */}
            <span className="live-meta hidden md:inline text-[12.5px] whitespace-nowrap">
              {primary.kind === "call" ? (
                <>
                  {lineLabelFor(primary)} line · ringing{" "}
                  <span className="tabular-nums">{elapsedLabel(primary.startedAt, nowMs)}</span>
                </>
              ) : (
                <>
                  waiting{" "}
                  <span
                    className={`tabular-nums live-clock ${waitTone(elapsedMs(primary.startedAt, nowMs))}`}
                  >
                    {elapsedLabel(primary.startedAt, nowMs)}
                  </span>
                  {primary.state === "ai_holding" ? " · AI is holding" : ""}
                </>
              )}
            </span>
          </span>

          {/* ── what to do about it ── */}
          <span className="live-bc d1 flex items-center gap-2 shrink-0">
            <EventActions
              event={primary}
              pending={pendingId === primary.id}
              claimedByLabel={
                primary.state === "claimed" ? `Claimed — ${nameOf(primary.claimedBy)}` : null
              }
              onAnswer={() => void run(primary.id, () => answerCall(primary))}
              onDecline={() => void run(primary.id, () => declineCall(primary))}
              onTake={() => void run(primary.id, () => takeChat(primary))}
            />
          </span>

          <span className="flex-1" />

          {/* ── the quieter right-hand side ── */}
          <span className="live-bc d2 flex items-center gap-2.5 shrink-0">
            {secondaryChat && (
              <span className="live-chip hidden md:inline-flex">
                <span className="live-pulse amber" />
                <span className="flex shrink-0">
                  <ChatGlyph />
                </span>
                <span className="text-[12px] whitespace-nowrap">
                  Live chat waiting{" "}
                  <b
                    className={`font-semibold tabular-nums live-clock ${waitTone(
                      elapsedMs(secondaryChat.startedAt, nowMs),
                    )}`}
                  >
                    {elapsedLabel(secondaryChat.startedAt, nowMs)}
                  </b>
                  {secondaryChat.state === "ai_holding" ? " · AI is holding" : ""}
                </span>
                {secondaryChat.state === "claimed" ? (
                  <span className="text-[11.5px] whitespace-nowrap">
                    Claimed — {nameOf(secondaryChat.claimedBy)}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="live-mini am"
                    style={{ padding: "2px 8px" }}
                    disabled={pendingId === secondaryChat.id}
                    onClick={() => void run(secondaryChat.id, () => takeChat(secondaryChat))}
                  >
                    Take it
                  </button>
                )}
              </span>
            )}

            {/* The wrapper spans own the responsive hiding: the band's style block
                sets display on .live-mini itself, which beats md:* utilities on
                the button — both chips rendered at once (seen live 2026-08-03). */}
            {overflowDesktop > 0 && (
              <span className="hidden md:block">
                <button
                  type="button"
                  className="live-mini gy font-semibold"
                  onClick={() => setMoreOpen((v) => !v)}
                  aria-expanded={moreOpen}
                  title="Everything waiting right now"
                >
                  +{overflowDesktop} live
                </button>
              </span>
            )}
            {overflowMobile > 0 && (
              <span className="md:hidden">
                <button
                  type="button"
                  className="live-mini gy font-semibold"
                  onClick={() => setMoreOpen((v) => !v)}
                  aria-expanded={moreOpen}
                  title="Everything waiting right now"
                >
                  +{overflowMobile} live
                </button>
              </span>
            )}

            <button
              type="button"
              className="live-shrink"
              onClick={shrink}
              title="Hide — stays as a pill"
              aria-label="Hide the live band — it stays as a pill"
            >
              <ChevronUpGlyph />
            </button>
          </span>

          {/* Everything waiting, one row each. Not a portal: the band is already
              the top-most layout row, so an absolute child clears the app below
              it without escaping the chrome. */}
          {moreOpen && (
            <div
              ref={moreRef}
              className="live-more absolute right-3 top-full mt-1 z-[251] w-[300px] overflow-hidden"
              role="menu"
            >
              {shown.map((e) => (
                <div
                  key={e.id}
                  className="live-more-row flex items-center gap-2 px-2.5 py-2 text-[12px]"
                >
                  <span className={`live-pulse${e.kind === "chat" ? " amber" : ""}`} />
                  <span className={`flex shrink-0 ${e.kind === "chat" ? "text-[#b45309]" : "live-glyph"}`}>
                    {e.kind === "call" ? <PhoneGlyph size={13} /> : <ChatGlyph size={13} />}
                  </span>
                  <span className="truncate flex-1 min-w-0">
                    {e.kind === "call" ? callerLabel(e) : visitorLabel(e)}
                  </span>
                  <span
                    className={`tabular-nums shrink-0 ${
                      e.kind === "chat" ? `live-clock ${waitTone(elapsedMs(e.startedAt, nowMs))}` : "live-meta"
                    }`}
                  >
                    {elapsedLabel(e.startedAt, nowMs)}
                  </span>
                  <span className="shrink-0">
                    <EventActions
                      event={e}
                      compact
                      pending={pendingId === e.id}
                      claimedByLabel={e.state === "claimed" ? `Claimed — ${nameOf(e.claimedBy)}` : null}
                      onAnswer={() => void run(e.id, () => answerCall(e))}
                      onDecline={() => void run(e.id, () => declineCall(e))}
                      onTake={() => void run(e.id, () => takeChat(e))}
                    />
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* The shrunk state. Never a dismiss: it keeps counting, and one click
          brings the whole band back. */}
      {allAcked && phase === "closed" && oldest && (
        <button
          type="button"
          className={`live-pill${pillTone} fixed top-2 right-3 z-[250] inline-flex items-center gap-2 rounded-md px-2.5 py-1 text-[12px] font-medium`}
          onClick={() => clearAcks()}
          title="Still live — click to open"
        >
          <span className={`live-pulse${pillTone}`} />
          <span className="flex shrink-0">
            {visible.some((e) => e.kind === "call") ? <PhoneGlyph size={13} /> : <ChatGlyph size={13} />}
          </span>
          <span className="tabular-nums">{visible.length}</span>
          <span className="tabular-nums">{elapsedLabel(oldest.startedAt, nowMs)}</span>
        </button>
      )}
    </>
  );
}

/* ─── the action pair for one event ───────────────────────────────────────── */

function EventActions({
  event,
  pending,
  claimedByLabel,
  compact = false,
  onAnswer,
  onDecline,
  onTake,
}: {
  event: LiveEvent;
  pending: boolean;
  /** Non-null once somebody holds the event — the actions become a quiet
   *  label. The row STAYS until it ends, so the team can see who has it. */
  claimedByLabel: string | null;
  compact?: boolean;
  onAnswer: () => void;
  onDecline: () => void;
  onTake: () => void;
}) {
  if (claimedByLabel) {
    return <span className="live-quiet text-[11.5px] whitespace-nowrap">{claimedByLabel}</span>;
  }
  const pad = compact ? { padding: "2px 8px" } : undefined;
  if (event.kind === "call") {
    return (
      <span className="inline-flex items-center gap-2">
        <button type="button" className="live-mini em" style={pad} disabled={pending} onClick={onAnswer}>
          {!compact && <PhoneGlyph />}
          Answer
        </button>
        <button type="button" className="live-mini rd" style={pad} disabled={pending} onClick={onDecline}>
          Decline
        </button>
      </span>
    );
  }
  return (
    <button type="button" className="live-mini am" style={pad} disabled={pending} onClick={onTake}>
      Take it
    </button>
  );
}
