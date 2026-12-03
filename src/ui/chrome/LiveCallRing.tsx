"use client";

/* ═══ LiveCallRing — turn a real inbound call into the on-screen ring ═══════════
   Phase A of per-user live-call routing (briefs/per-user-live-call-routing.md).
   The worker broadcasts a "ring" the moment a DIDWW call starts; this bridge
   listens and pops the existing CallerPop card — but ONLY on the screen of the
   operator who should take it: the line's responsible owner within their working
   hours, or (if the owner is away) an eligible + available teammate of that line's
   entity. Every signed-in SPRKS runs decideRing locally; only the right ones ring.

   Renders nothing — it's a behaviour bridge mounted beside CallerPop. SCREEN layer
   only: it decides whose screen rings, not which physical phone rings (phone.systems
   owns that). The pop is BEST-EFFORT (a live broadcast is lost if this client is
   offline at that instant) — the call always lands in the Inbox via the worker's
   end-of-call write, which is the durable record.

   Broadcast (not a DB subscription) is deliberate: a ring is ephemeral — you only
   want it if you're online right now. It uses a FIXED channel name ("voice:ring")
   so the worker's sends and every client's listener share the same topic, with a
   small reconnect loop for the self-hosted Realtime drops. */

import { useEffect, useRef } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { useIncomingCall } from "@/ui/chrome/IncomingCallProvider";
import { useCurrentOperatorId } from "@/lib/auth/useCurrentOperatorId";
import { useAllUsers } from "@/data/usersHooks";
import {
  useVoiceLineOwners,
  getLineOwnerId,
  lineAlwaysRing,
} from "@/data/voice-line-owners";
import { decideRing } from "@/ui/chrome/callRouting";
import { lineForExt, lineForDialed } from "@/data/phone-lines";
import { installAttentionPrimer } from "@/logic/alerts/attentionPrimer";
import { startInboundRingSignals } from "@/logic/calls/callRingAlerts";
import { holdsOrCouldHoldRingLeadership } from "@/ui/chrome/softphone/ringLock";
import {
  endCallLiveEventByCallId,
  insertCallLiveEvent,
} from "@/lib/supabase/liveEventsRepo";
import { setTitleBadge, clearTitleBadge } from "@/ui/chrome/tabTitle";
import { useSoftphoneOptional } from "@/ui/chrome/softphone/SoftphoneProvider";
import { isCallLive } from "@/ui/chrome/softphone/sipSession";

const RING_CHANNEL = "voice:ring";
/** Safety backstop: drop a live ring still on screen after this long if no `end`
    arrived (a missed dismiss should never leave a stale card ringing forever). */
const MAX_RING_MS = 120_000;

type RingPayload = { callId?: string; fromNumber?: string; dialed?: string; ext?: string; startedAt?: string };
type EndPayload = { callId?: string };

export function LiveCallRing() {
  const { incoming, ring, dismiss } = useIncomingCall();
  const currentUserId = useCurrentOperatorId();
  const users = useAllUsers();
  // Keep the shared owner cache hydrated + realtime-fresh so decideRing can read
  // ownership synchronously when a ring lands.
  useVoiceLineOwners();

  // Refs so the broadcast subscription doesn't re-subscribe on every roster /
  // owner / call-state change — the handler reads the latest values at fire time.
  const usersRef = useRef(users);
  const meRef = useRef(currentUserId);
  const incomingRef = useRef(incoming);
  const ringRef = useRef(ring);
  const dismissRef = useRef(dismiss);
  usersRef.current = users;
  meRef.current = currentUserId;
  incomingRef.current = incoming;
  ringRef.current = ring;
  dismissRef.current = dismiss;

  const liveCallIdsRef = useRef<Set<string>>(new Set());
  const backstopRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    if (!supabaseConfigured()) return;

    const clearBackstop = (callId: string) => {
      const t = backstopRef.current.get(callId);
      if (t) {
        clearTimeout(t);
        backstopRef.current.delete(callId);
      }
    };

    /* Close the durable event for a call that is over. Leader-gated (one writer
       is tidier) but idempotent server-side, so a second tab getting there first
       costs nothing. The OUTCOME is read from the row, never assumed: a claimed
       call was answered by whoever claimed it. */
    const endLiveCallEvent = (callId: string) => {
      if (!holdsOrCouldHoldRingLeadership()) return;
      void endCallLiveEventByCallId(callId, "missed").catch((err) =>
        console.warn("[voice:ring] live event end failed:", err),
      );
    };

    const handleRing = (payload: RingPayload) => {
      const dialed = payload.dialed ?? payload.ext ?? "";
      const callId = payload.callId;
      if (!dialed || !callId) return;
      // Dedupe: a retried/re-fired ring for a call we already popped (still active,
      // even if the operator has dismissed the card) must not pop again.
      if (liveCallIdsRef.current.has(callId)) return;
      const decision = decideRing({
        dialed,
        currentUserId: meRef.current,
        users: usersRef.current,
        nowMs: Date.now(),
        resolveOwner: (ext) => ({ ownerUserId: getLineOwnerId(ext), alwaysRing: lineAlwaysRing(ext) }),
      });
      /* A fail-open ring is a real gap that put a call through anyway — an
         unknown extension, an unresolved identity, a line nobody owns. Warn in
         EVERY environment: these used to be silent drops, and the whole point
         of ringing anyway is that the underlying gap gets noticed and fixed. */
      if (decision.failOpen) {
        console.warn(`[voice:ring] ${callId} on ${dialed} → RING (fail-open: ${decision.reason})`);
      } else if (process.env.NODE_ENV !== "production") {
        console.warn(`[voice:ring] ${callId} on ${dialed} → ${decision.ring ? "RING" : "skip"} (${decision.reason})`);
      }
      if (!decision.ring) return;
      const ext = decision.line?.ext ?? dialed;
      ringRef.current({
        callId,
        fromNumber: payload.fromNumber ?? "Unknown",
        ext,
        startedAt: payload.startedAt,
      });
      /* ── the DURABLE record (briefs/live-attention-band.md B5) ────────────
         The card above is best-effort — it exists only on the screens that are
         online at this instant. The live_event is the row that survives: a tab
         opening ten seconds later, or waking from sleep, reads it and shows the
         band. Leader-gated for cleanliness, never for correctness — the dedupe
         key is unique and the write ignores duplicates, so several tabs racing
         at the first instant of a ring collapse into one row. That is why the
         probe is allowed to fail OPEN: a skipped write is a lost call, a
         duplicate write is nothing at all.

         No clocks are sent (the database stamps them, INV-2), and the owner is
         the line's owner on record. An unknown extension resolves to no line,
         no entity and no owner — which is the fail-open direction: an event
         with a null owner is visible to EVERYONE immediately. */
      if (holdsOrCouldHoldRingLeadership()) {
        void insertCallLiveEvent({
          callId,
          fromNumber: payload.fromNumber ?? null,
          lineExt: ext,
          entity: decision.line?.entity ?? null,
          ownerUserId: getLineOwnerId(ext),
        }).catch((err) => console.warn("[voice:ring] live event insert failed:", err));
      }
      liveCallIdsRef.current.add(callId);
      clearBackstop(callId);
      backstopRef.current.set(
        callId,
        setTimeout(() => {
          if (incomingRef.current?.callId === callId) dismissRef.current();
          liveCallIdsRef.current.delete(callId);
          backstopRef.current.delete(callId);
          /* Nobody acted for two minutes and no `end` ever arrived. Close the
             event honestly rather than leaving a ring on the band forever —
             claimed calls close as answered, the rest as missed (which is what
             becomes the inbox call-back row). */
          endLiveCallEvent(callId);
        }, MAX_RING_MS),
      );
    };

    const handleEnd = (payload: EndPayload) => {
      const callId = payload.callId;
      if (!callId) return;
      endLiveCallEvent(callId);
      const wasLive = liveCallIdsRef.current.has(callId);
      clearBackstop(callId);
      liveCallIdsRef.current.delete(callId);
      // Auto-dismiss a card WE rang from the live stream — never yank a manually-
      // fired test ring or a different call. `wasLive && no card showing` covers
      // the very-short-call race where `end` arrives before the ring has rendered
      // (incomingRef still lags): we still dismiss the about-to-render card without
      // touching an unrelated one.
      if (incomingRef.current?.callId === callId || (wasLive && !incomingRef.current)) {
        dismissRef.current();
      }
    };

    let channel: RealtimeChannel | null = null;
    let disposed = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const teardown = () => {
      if (channel) {
        try {
          void supabase().removeChannel(channel);
        } catch {
          /* client tearing down */
        }
        channel = null;
      }
    };

    const connect = () => {
      if (disposed) return;
      teardown();
      channel = supabase()
        .channel(RING_CHANNEL, { config: { broadcast: { self: false } } })
        .on("broadcast", { event: "ring" }, (m: { payload?: unknown }) =>
          handleRing((m.payload ?? {}) as RingPayload),
        )
        .on("broadcast", { event: "end" }, (m: { payload?: unknown }) =>
          handleEnd((m.payload ?? {}) as EndPayload),
        )
        .subscribe((status: string) => {
          if (disposed) return;
          if (status === "SUBSCRIBED") {
            attempt = 0;
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            const delay = Math.min(1000 * 2 ** attempt, 15000) + Math.random() * 500;
            attempt += 1;
            if (retry) clearTimeout(retry);
            retry = setTimeout(connect, delay);
          }
        });
    };

    const onWake = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (!channel || (channel.state as string) !== "joined") {
        attempt = 0;
        connect();
      }
    };

    connect();
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onWake);
    if (typeof window !== "undefined") window.addEventListener("online", onWake);

    return () => {
      disposed = true;
      if (retry) clearTimeout(retry);
      for (const t of backstopRef.current.values()) clearTimeout(t);
      backstopRef.current.clear();
      teardown();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onWake);
      if (typeof window !== "undefined") window.removeEventListener("online", onWake);
    };
  }, []);

  /* ── The ring itself: sound, notification, tab title ─────────────────────
     Everything below runs off the CARD, not the broadcast, so it covers a live
     ring and the in-app "Simulate call" launcher identically, and it ends the
     instant anything clears the card — Answer, Decline, Missed, the ✕, the
     `end` event, or the MAX_RING_MS backstop above. There is no second
     stop-path to keep in sync.

     Arm the shared first-gesture primer here too (audio unlock + Notification
     permission). It is reference-counted and shared with the live-chat chime,
     so this is one more holder of the SAME listener, never a rival one. */
  useEffect(() => installAttentionPrimer(), []);

  /* A call that has been picked up in the browser is no longer RINGING — the
     card stays up for the in-call controls, but the tone must stop the moment
     media is being negotiated. */
  const softphone = useSoftphoneOptional();
  const callLive = softphone ? isCallLive(softphone.state) : false;
  const ringingCallId = incoming && !callLive ? incoming.callId : null;
  const caller = incoming?.fromNumber ?? "";
  const ext = incoming?.ext ?? "";

  useEffect(() => {
    if (!ringingCallId) return;
    /* Visual — EVERY eligible tab, so a background tab shows the call in the
       one pixel the operator can see there. */
    setTitleBadge(`📞 ${caller || "Incoming call"} — SPRKS`);
    /* Audible — the ring leader only (one tab of this browser profile). */
    const lineLabel = (lineForExt(ext) ?? lineForDialed(ext))?.label;
    const stopSignals = startInboundRingSignals({ caller, lineLabel });
    return () => {
      stopSignals();
      clearTitleBadge();
    };
  }, [ringingCallId, caller, ext]);

  return null;
}
