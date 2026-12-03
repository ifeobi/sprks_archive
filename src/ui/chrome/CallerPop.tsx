"use client";

/* ═══ CallerPop — the incoming-call card (Stage 1 of the voice channel) ═══
   When a call rings (briefs/voice-channel-in-sprks.md), a card appears at the
   app shell showing WHO is calling, WHICH brand line they dialed (→ legal
   entity), and their OPEN INQUIRIES — so the operator picks up already knowing
   the context. Answering (or marking missed) writes a structured call LOG onto
   the contact's conversation via DeskStore.logInboundCall, which awaits the
   Supabase save and reports the real result here (no placebo "saved").

   PHASE B (in-browser softphone): when the operator's softphone is online AND a
   real SIP call is ringing the browser, "Answer" becomes "Answer here" — the call
   is picked up in the browser (mic + audio) and the card grows in-call controls
   (mute / hang up / live timer). When the softphone isn't registered (the scaffold
   default until phone.systems provisioning exists), the card honestly says "answer
   on your phone" and keeps today's log-only behaviour. Either way the call logs.

   Suggest-first: this NEVER auto-creates an Inquiry. Promoting a call to an
   inquiry stays human-confirmed through the normal Inbox flow.

   The test-call launcher lives in Settings → Phone & Voice (DeskVoice). This
   component renders ONLY the real ringing card; with no call ringing it renders
   nothing. */

import { useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useIncomingCall } from "@/ui/chrome/IncomingCallProvider";
import { useSoftphoneOptional } from "@/ui/chrome/softphone/SoftphoneProvider";
import { pickupFailureMessage, type PickupFailure } from "@/ui/chrome/softphone/pickupFailureMessage";
import { useDeskStore } from "@/ui/desk/DeskStore";
import { useContacts } from "@/lib/supabase/useContacts";
import { useToast } from "@/ui/Toast";
import { lineForDialed, lineForExt } from "@/data/phone-lines";
import { getUser } from "@/data/users";
import { useAllUsers } from "@/data/usersHooks";
import { useCurrentOperatorId } from "@/lib/auth/useCurrentOperatorId";
import { matchContactByPhone } from "@/logic/desk/phoneMatch";
import { channelMeta } from "@/ui/Icons";
import { entityColors, BRAND_COLORS, ENTITY_META } from "@/ui/tokens";
import { NavigationContext } from "@/ui/chrome/Chrome";
import { registerCallActions, useCallCardSpotlight } from "@/ui/chrome/useCallActions";
import { ContactAvatar } from "@/ui/desk/ContactAvatar";
import { useResolvedAvatars } from "@/logic/desk/useResolvedAvatars";
import { pickContactAvatar } from "@/logic/desk/contactAvatar";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Inquiry stages that are CLOSED — everything else counts as open/active. */
const TERMINAL_STAGES = new Set(["won", "lost", "archived"]);

function CloseIcon() {
  return (
    <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 12 12">
      <path d="M3 3l6 6M9 3l-6 6" />
    </svg>
  );
}

function MicIcon() {
  return (
    <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 16 16">
      <rect x="6" y="2" width="4" height="8" rx="2" />
      <path d="M4 8a4 4 0 0 0 8 0M8 12v2" />
    </svg>
  );
}

function MicMutedIcon() {
  return (
    <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 16 16">
      <rect x="6" y="2" width="4" height="8" rx="2" />
      <path d="M4 8a4 4 0 0 0 8 0M8 12v2M2 2l12 12" />
    </svg>
  );
}

function HangupIcon() {
  return (
    <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 16 16">
      <path d="M2.5 9.5c3-3 8-3 11 0 .8.8.3 1.6-.5 1.8l-2 .4c-.6.1-1-.2-1.1-.7l-.2-1c-1-.4-2.2-.4-3.2 0l-.2 1c-.1.5-.5.8-1.1.7l-2-.4c-.8-.2-1.3-1-.5-1.8Z" />
    </svg>
  );
}

/** Fallback avatar glyphs for callers with no contact photo/initials. */
function PersonGlyph() {
  return (
    <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6" />
    </svg>
  );
}

function UsersGlyph() {
  return (
    <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
      <circle cx="9" cy="8" r="3" />
      <path d="M3 19c0-3 2.7-5 6-5s6 2 6 5" />
      <path d="M16 5.4a3 3 0 0 1 0 5.6M17.5 14.3c2 .5 3.5 2.1 3.5 4.4" />
    </svg>
  );
}

/** Chevron shown on hover to signal a tappable open-inquiry row. */
function ChevronRightIcon() {
  return (
    <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 12 12">
      <path d="M4.5 3l3.5 3-3.5 3" />
    </svg>
  );
}

/** Filled star for a known caller's 1–3 rating. */
function StarIcon() {
  return (
    <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2l2.9 6.3 6.9.7-5.1 4.6 1.4 6.8L12 17.8 5 21.2l1.4-6.8L1.3 9.7l6.9-.7z" />
    </svg>
  );
}

function CopyIcon({ className }: { className?: string }) {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h10" />
    </svg>
  );
}

/** The caller's number, click-to-copy with a hover copy icon. Stops propagation so
    it never triggers an enclosing row action. */
function CopyableNumber({ value, onCopy }: { value: string; onCopy: (v: string) => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onCopy(value);
      }}
      className="group/num inline-flex items-center gap-1 align-baseline tabular-nums hover:text-gray-700 transition-colors"
      title="Copy number"
    >
      {value}
      <CopyIcon className="opacity-0 group-hover/num:opacity-100 transition-opacity text-gray-400" />
    </button>
  );
}

/** Live call-duration clock — m:ss, ticking each second from startedAt. */
function useCallTimer(startedAt?: number): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [startedAt]);
  if (!startedAt) return "0:00";
  const s = Math.max(0, Math.floor((now - startedAt) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

type SoftphoneHint = { tone: "ok" | "muted"; text: string } | null;

export function CallerPop() {
  const { incoming, dismiss } = useIncomingCall();
  const softphone = useSoftphoneOptional();
  const store = useDeskStore();
  const { contacts } = useContacts();
  const toast = useToast();
  const nav = useContext(NavigationContext);
  const [busy, setBusy] = useState(false);
  /* The last in-browser pickup failure, captured the instant the call fails — because
     SoftphoneProvider auto-clears the failed call state after 1.5s, so reading it off
     softphone.state at render time would flash and vanish before the operator can read
     it (Codex review, 2026-06-25). Held here until a new call rings or a fresh pickup
     is attempted, so the reason (and its technical detail) stay on the card. */
  const [pickupError, setPickupError] = useState<PickupFailure | null>(null);
  /* Set when the operator clicked "Answer here" — gates the answered-log on a real connect. */
  const answerInitiatedRef = useRef(false);
  /* The in-flight "answered" log promise for the live browser call — consumed when the
     call ends, so navigation uses THIS call's conversation id. No shared mutable id that
     a slow save could leave stale for the next call. */
  const answerLogRef = useRef<Promise<{ ok: boolean; conversationId: string | null }> | null>(null);
  /* Set on a DELIBERATE end (answered-then-ended, declined, or hung up) so the card
     dismisses when the call ends. A FAILED pickup does NOT set it — the card stays so
     the operator can still answer on their phone + log it. */
  const dismissOnEndRef = useRef(false);

  /* logInboundCall (on answer) resolves the caller's existing thread from the
     conversations list. That list is now lazy (only Desk/Sales pages request
     it), so on a non-desk page it may not be loaded when a call arrives —
     request it the instant a call rings (seconds before the operator answers)
     so the thread resolves instead of minting a duplicate. Idempotent. */
  useEffect(() => {
    if (incoming) store.requestDeskDomains(["conversations", "inquiries"]);
  }, [incoming, store]);

  /* Whether THIS operator may see the commercial thread behind the caller. A line
     can be owned by an internal-only operator (the atelier manager answers the
     Antwerp Ateliers line — see canAnswerCalls on User), so the card shows
     everyone who's calling and on which line, but the client thread stays with
     client-track operators. It gates BOTH the open-inquiry list on the card AND
     the post-answer jump into the conversation — hiding the list while still
     landing them in that thread would be a gate in name only.
     Read from the HYDRATED roster, not the static seed: an operator created in
     Settings has no seed row, so getUser() alone would read a genuinely
     client-facing teammate as internal on every call. Unknown → no client context.

     The NULLABLE hook on purpose (2026-08-02 review gate). The defaulting hook
     answered "u-ben" for an unresolved login, so a still-loading or unmapped
     session inherited Ben's client-track permission and saw the caller's open
     inquiries — and was navigated into their thread after answering. Permission
     fails CLOSED here. Nothing else on this card depends on it: the ring, the
     caller's identity, Answer, Answer here, Decline and Missed all work exactly
     the same with no identity at all. This must never become a ring drop. */
  const operatorId = useCurrentOperatorId();
  const roster = useAllUsers();
  const showClientContext = operatorId
    ? ((roster.find((u) => u.id === operatorId) ?? getUser(operatorId))?.canSeeClientTrack ?? false)
    : false;

  /* Resolve the dialed line, the matched contact, and the contact's open
     inquiries. Memoised on the live call + store reads. */
  const ctx = useMemo(() => {
    if (!incoming) return null;
    const line = lineForExt(incoming.ext) ?? lineForDialed(incoming.ext);
    const match = matchContactByPhone(incoming.fromNumber, contacts as any[]);
    const contact = match.ambiguous ? null : match.contact;
    let openInquiries: any[] = [];
    if (contact) {
      /* A deal links by the contact's numeric legacy id OR its Supabase uuid —
         and `Deal.contactId` is loosely typed (may hold either at runtime), so
         compare on the stringified key set rather than `===` (which would make
         number-vs-uuid-string a dead branch that hides a uuid-only contact's
         inquiries). */
      const keys = [contact.id, contact.uuid]
        .filter((v) => v !== undefined && v !== null)
        .map((v) => String(v));
      openInquiries = (store.deals as any[]).filter(
        (d) => keys.includes(String(d.contactId)) && !TERMINAL_STAGES.has(d.stage),
      );
    }
    return { line, match, contact, openInquiries };
  }, [incoming, contacts, store.deals]);

  /* Which company an UNKNOWN line's call belongs to. Deliberately unset until
     the operator picks: a call on an extension SPRKS doesn't know is still a
     real call (it rings — that direction is locked), but filing it under a
     guessed company puts a customer conversation in the wrong entity's books
     forever. No pre-selection, no default. Reset on every new call below. */
  const [entityPick, setEntityPick] = useState<"br" | "oj" | "gd" | null>(null);
  const needsEntityPick = !!incoming && !ctx?.line;

  /* The durable call log (answered / missed). Returns the conversation id on a
     real save, or null. Separated from dismiss/navigate so an in-app pickup can
     log at answer-time yet keep the card up for the in-call controls. */
  const logCall = useCallback(
    async (status: "answered" | "missed"): Promise<{ ok: boolean; conversationId: string | null }> => {
      if (!incoming || !ctx) return { ok: false, conversationId: null };
      if (!ctx.line && !entityPick) {
        /* Refuse rather than guess — and say exactly why, so the operator can
           act on it instead of reading a generic save failure. */
        toast.show("Pick the company first — this line isn't set up in SPRKS yet.", "error");
        return { ok: false, conversationId: null };
      }
      const res = await store.logInboundCall({
        callId: incoming.callId,
        fromNumber: incoming.fromNumber,
        ext: incoming.ext,
        status,
        startedAt: incoming.startedAt,
        contact: ctx.contact ?? null,
        /* Only consulted when the extension resolves to no known line — the
           line's own entity always wins. */
        entityOverride: entityPick ?? undefined,
        /* Let the store stamp the current operator (its auth-resolved
           currentUserId) — passing the seed user here would assign every
           operator's call to Ben. */
        simulated: incoming.simulated,
      });
      const lineLabel = ctx.line?.label ?? "the line";
      if (res.ok) {
        toast.show(
          status === "answered"
            ? `Call logged on the ${lineLabel} thread`
            : `Missed call logged on the ${lineLabel} thread`,
          "success",
        );
        return { ok: true, conversationId: res.conversationId ?? null };
      }
      /* Honest failure — the log is in the thread locally but didn't save. */
      toast.show("Logged locally — couldn't save to the server. Retry.", "error");
      return { ok: false, conversationId: null };
    },
    [incoming, ctx, store, toast, entityPick],
  );

  /* Today's path: log → dismiss → (answered) open the thread. Used for "Missed",
     and for "Answer & log" when the softphone can't pick up here. */
  const handleLog = useCallback(
    async (status: "answered" | "missed") => {
      if (busy) return;
      setBusy(true);
      const r = await logCall(status);
      setBusy(false);
      /* Only dismiss when the log actually SAVED. On a save failure logCall already
         showed a "Retry" toast, and this card is the only place that can retry the
         same callId — dismissing it would strand the call local-only. */
      if (r.ok) {
        dismiss();
        if (status === "answered" && r.conversationId && showClientContext) {
          nav.navigate({ kind: "conversation", id: r.conversationId });
        }
      }
    },
    [busy, logCall, dismiss, nav],
  );

  /* In-app pickup: accept the SIP call in the browser. Do NOT log "answered" here —
     the answer can still fail (mic denied / SIP reject). We only log answered once
     media is actually established (see the effect below), so a failed pickup never
     persists a false answered record. The card stays up showing in-call controls. */
  const handleAnswerHere = useCallback(async () => {
    if (!softphone || busy) return;
    setPickupError(null); // clear any prior failure — this is a fresh attempt
    setBusy(true);
    /* Set the gate BEFORE awaiting answer(): on a fast connect the softphone dispatches
       on_call (media established) WHILE answer() is still pending, and the media-established
       effect bails if this flag isn't already true — so a quick call would never log. */
    answerInitiatedRef.current = true;
    try {
      await softphone.answer();
    } catch {
      /* failure surfaces via the softphone call state (CALL_FAILED) + the effect below */
    }
    setBusy(false);
  }, [softphone, busy]);

  const handleHangup = useCallback(() => {
    dismissOnEndRef.current = true; // deliberate end → dismiss the card once the call ends
    void softphone?.hangup();
  }, [softphone]);

  /* Read BEFORE the early return so the two extracted actions below (and the
     registration the live band drives) can be hooks. Same values, same source,
     same meaning as the render code that used to compute them further down. */
  const sp = softphone?.state;
  const pickupHere = sp?.call.status === "incoming";
  const callLive = sp?.call.status === "answering" || sp?.call.status === "on_call";

  /* ── the card's two REAL actions, named ───────────────────────────────────
     Extracted verbatim from the JSX so the live band can run exactly these and
     nothing else (briefs/live-attention-band.md B5). One answer path, one
     decline path — a second implementation in the band would drift and start
     writing call logs this one refuses to write. */

  /** The primary button: pick up in the browser when a SIP invite is ringing
   *  here, otherwise log the answer. */
  const handlePrimaryAnswer = useCallback(() => {
    if (pickupHere) void handleAnswerHere();
    else void handleLog("answered");
  }, [pickupHere, handleAnswerHere, handleLog]);

  /** Missed / Decline. A browser SIP invite that's still ringing must be
   *  DECLINED as well as logged — logging alone leaves the session ringing with
   *  no controls until the remote cancels, blocking the next call. */
  const handleMissed = useCallback(() => {
    if (pickupHere) void softphone?.hangup();
    void handleLog("missed");
  }, [pickupHere, softphone, handleLog]);

  /* Published to the live band through a stable registration: the functions are
     read from refs at CLICK time, so one call = one register/withdraw pair and
     the band never holds a stale closure over `busy` or the company pick. */
  const primaryAnswerRef = useRef(handlePrimaryAnswer);
  primaryAnswerRef.current = handlePrimaryAnswer;
  const missedRef = useRef(handleMissed);
  missedRef.current = handleMissed;
  const entityBlockedRef = useRef(false);
  entityBlockedRef.current = needsEntityPick && !entityPick;

  const registeredCallId = incoming?.callId;
  useEffect(() => {
    if (!registeredCallId) return;
    return registerCallActions({
      callId: registeredCallId,
      answer: () => primaryAnswerRef.current(),
      decline: () => missedRef.current(),
      isBlockedByEntityPick: () => entityBlockedRef.current,
    });
  }, [registeredCallId]);

  /* Raised + pulsing for a moment when the band throws the operator here to
     finish something only this card can ask (today: the company pick on a line
     SPRKS doesn't know). */
  const spotlight = useCallCardSpotlight();

  const handleToggleMute = useCallback(() => {
    softphone?.toggleMute();
  }, [softphone]);

  /* Copy the caller's number to the clipboard (paste into WhatsApp / notes without
     leaving the call). Honest toast either way — clipboard can be blocked. */
  const handleCopyNumber = useCallback(
    (num: string) => {
      const ok = () => toast.show("Number copied", "success");
      const fail = () => toast.show("Couldn't copy — select the number to copy it", "error");
      try {
        const p = navigator.clipboard?.writeText(num);
        if (p && typeof p.then === "function") p.then(ok, fail);
        else ok();
      } catch {
        fail();
      }
    },
    [toast],
  );

  /* A NEW call resets any leftover answer/dismiss state from a prior one — these refs
     persist because CallerPop stays mounted across calls, so a stale flag could otherwise
     mislog or mis-dismiss the next call. */
  const incomingCallId = incoming?.callId;
  // Latest incoming call id, readable from async continuations so a late log resolve can
  // tell whether the call it belongs to is still the one on screen.
  const currentCallIdRef = useRef(incomingCallId);
  currentCallIdRef.current = incomingCallId;
  useEffect(() => {
    answerInitiatedRef.current = false;
    answerLogRef.current = null;
    dismissOnEndRef.current = false;
    setPickupError(null); // a new call starts with a clean slate
    /* A company picked for the LAST unknown-line call must never carry over to
       the next one — that is exactly the mis-filing this guard exists to stop. */
    setEntityPick(null);
  }, [incomingCallId]);

  const callStatus = softphone?.state.call.status;
  // Latest failure reason, readable from the failure effect without adding the
  // per-render softphone object to its deps (would re-fire the effect every render).
  const endedReasonRef = useRef(softphone?.state.call.endedReason);
  endedReasonRef.current = softphone?.state.call.endedReason;

  /* Log "answered" ONLY when the browser pickup actually connects (media established).
     Never on a failed answer (mic denied / SIP reject) — that would persist a false
     answered record AND would dismiss the card the operator still needs to answer on
     their phone. The log promise is kept (not its eventual value) so the end effect can
     navigate with THIS call's conversation id. */
  useEffect(() => {
    if (!answerInitiatedRef.current) return;
    if (callStatus === "on_call") {
      answerInitiatedRef.current = false;
      dismissOnEndRef.current = true;
      answerLogRef.current = logCall("answered");
    } else if (callStatus === "failed") {
      answerInitiatedRef.current = false;
      // Re-enable the actions: when the 20s watchdog fails the call while answer() is
      // still pending (e.g. an unanswered mic prompt), handleAnswerHere never reaches its
      // own setBusy(false), so without this the card stays disabled and the operator can't
      // fall back to Missed / Log (Codex review, 2026-06-25). Idempotent with the await path.
      setBusy(false);
      // Surface the REAL reason (mic blocked / no device / media couldn't connect) instead
      // of one generic line, and hold it on the card past the 1.5s auto-clear.
      const failure = pickupFailureMessage(endedReasonRef.current);
      setPickupError(failure);
      toast.show(failure.guidance, "error");
    }
  }, [callStatus, logCall, toast]);

  /* Dismiss the screen-pop when a browser call ENDS after a deliberate end action
     (answered-then-ended, declined, or hung up via the controls / header ✕). A FAILED
     pickup is excluded — the card stays so the operator can answer on their phone.
     Navigation waits on this call's own log promise, so a slow save can't strand or
     stale the thread target. */
  useEffect(() => {
    if (callStatus !== "ended" && callStatus !== "none") return;
    // ANY terminal state ends a pending answer attempt — clear it so a later call can't
    // consume a stale "answer initiated" (e.g. the caller cancels while we're still
    // connecting, which never hits on_call or failed).
    answerInitiatedRef.current = false;
    if (!dismissOnEndRef.current) return;
    dismissOnEndRef.current = false;
    const logP = answerLogRef.current;
    answerLogRef.current = null;
    const endedCallId = currentCallIdRef.current; // the call that's ending now
    /* Act ONLY if the SAME call is still on screen. On back-to-back calls a late log
       resolve must not dismiss/redirect the NEXT call's card. */
    const finish = (convId?: string | null) => {
      if (currentCallIdRef.current !== endedCallId) return;
      dismiss();
      if (convId && showClientContext) nav.navigate({ kind: "conversation", id: convId });
    };
    if (logP) {
      // Answered in-browser: dismiss + open the thread ONLY once the durable log SAVED.
      // If it failed, keep the card — logCall already showed a "Retry" toast, and
      // Missed/Log re-attempts the same call id (no stranding an answered call unsaved).
      void logP.then((r) => {
        if (r.ok) finish(r.conversationId);
      });
    } else {
      // Declined / hung up a call we never logged — nothing to persist, just close.
      finish();
    }
  }, [callStatus, dismiss, nav]);

  if (!incoming || !ctx) return null;

  /* Honest softphone status line under the actions (hidden while a call is live —
     the in-call controls speak for themselves). */
  const softphoneHint: SoftphoneHint = (() => {
    if (callLive || !softphone) return null;
    if (sp?.registration === "registered") {
      return { tone: "ok", text: "Softphone online — you can answer here." };
    }
    if (sp?.registration === "setup_required") {
      return { tone: "muted", text: "Answer on your phone — in-browser calling isn't set up yet." };
    }
    if (sp?.registration === "failed") {
      return { tone: "muted", text: "Softphone offline — answer on your phone." };
    }
    return null;
  })();

  return (
    <CallCard
      line={ctx.line}
      match={ctx.match}
      contact={ctx.contact}
      openInquiries={ctx.openInquiries}
      showInquiries={showClientContext}
      fromNumber={incoming.fromNumber}
      busy={busy}
      callLive={callLive}
      pickupHere={!!pickupHere}
      muted={!!sp?.call.muted}
      callConnecting={sp?.call.status === "answering"}
      startedAt={sp?.call.startedAt}
      softphoneHint={softphoneHint}
      pickupError={pickupError}
      /* Unknown line → the operator must say which company before anything is
         written. The RING, Answer here and Decline are untouched; only the
         durable log waits on the pick. */
      needsEntityPick={needsEntityPick}
      entityPick={entityPick}
      onPickEntity={setEntityPick}
      onAnswer={() => handleLog("answered")}
      onAnswerHere={handleAnswerHere}
      /* A browser SIP invite that's still ringing must be DECLINED when marked
         Missed — logging "missed" alone leaves the session ringing/busy with no
         controls until the remote cancels, blocking the next call (the header ✕
         already declines; Missed now matches it). */
      onMissed={handleMissed}
      onHangup={handleHangup}
      spotlight={spotlight}
      onToggleMute={handleToggleMute}
      /* While a browser call is ringing or live, the header ✕ declines/hangs up (which
         ends the call and dismisses the card) instead of orphaning the SIP session. */
      onDismiss={callLive || pickupHere ? handleHangup : dismiss}
      /* Jump to the deal mid-call — the pop stays mounted in the Chrome shell (call
         keeps ringing / stays live), so navigating never drops the call. */
      onOpenInquiry={(id) => nav.navigate({ kind: "inquiry", id })}
      onCopyNumber={handleCopyNumber}
    />
  );
}

/* ─── In-call controls (shown once a browser call is connecting / live) ─── */
function InCallControls({
  muted,
  connecting,
  startedAt,
  onToggleMute,
  onHangup,
}: {
  muted: boolean;
  connecting: boolean;
  startedAt?: number;
  onToggleMute: () => void;
  onHangup: () => void;
}) {
  const elapsed = useCallTimer(startedAt);
  return (
    <div className="flex items-center gap-2 px-4 pb-2.5 pt-1.5">
      <span className="flex items-center gap-1.5 min-w-0">
        <span
          className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"
          style={{ animation: "callPulse 1.4s ease-in-out infinite" }}
        />
        {connecting ? (
          <span className="text-[12px] font-medium text-emerald-600">Connecting…</span>
        ) : (
          <span className="flex items-baseline gap-1.5">
            <span className="text-[10px] font-medium text-emerald-600 uppercase tracking-wide">On call</span>
            <span className="text-[16px] font-medium text-gray-800 tabular-nums leading-none">{elapsed}</span>
          </span>
        )}
      </span>
      <span className="flex-1" />
      <button
        onClick={onToggleMute}
        aria-pressed={muted}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-lg border transition-colors ${
          muted
            ? "border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100"
            : "border-gray-200 text-gray-600 hover:bg-gray-50"
        }`}
      >
        {muted ? <MicMutedIcon /> : <MicIcon />}
        {muted ? "Unmute" : "Mute"}
      </button>
      <button
        onClick={onHangup}
        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 transition-colors"
      >
        <HangupIcon />
        Hang up
      </button>
    </div>
  );
}

/* ─── The ringing card ─── */
function CallCard({
  line,
  match,
  contact,
  openInquiries,
  showInquiries,
  fromNumber,
  busy,
  callLive,
  pickupHere,
  muted,
  callConnecting,
  startedAt,
  softphoneHint,
  pickupError,
  needsEntityPick,
  entityPick,
  onPickEntity,
  onAnswer,
  onAnswerHere,
  onMissed,
  onHangup,
  onToggleMute,
  onDismiss,
  onOpenInquiry,
  onCopyNumber,
  spotlight,
}: {
  line: ReturnType<typeof lineForExt>;
  match: ReturnType<typeof matchContactByPhone>;
  contact: any | null;
  openInquiries: any[];
  showInquiries: boolean;
  fromNumber: string;
  busy: boolean;
  callLive: boolean;
  pickupHere: boolean;
  muted: boolean;
  callConnecting: boolean;
  startedAt?: number;
  softphoneHint: SoftphoneHint;
  pickupError: PickupFailure | null;
  /** The dialed extension resolves to no known line, so there is no entity to
   *  log the call under until the operator names one. */
  needsEntityPick: boolean;
  entityPick: "br" | "oj" | "gd" | null;
  onPickEntity: (e: "br" | "oj" | "gd" | null) => void;
  onAnswer: () => void;
  onAnswerHere: () => void;
  onMissed: () => void;
  onHangup: () => void;
  onToggleMute: () => void;
  onDismiss: () => void;
  /** Open an inquiry WITHOUT dismissing the pop — lets the operator jump to the
      deal while the call is still ringing or live (the card floats over it). */
  onOpenInquiry: (id: string) => void;
  /** Copy the caller's number to the clipboard. */
  onCopyNumber: (num: string) => void;
  /** The live band sent the operator here to finish something only this card can
   *  ask. Raise it above everything for a moment and pulse, so it is impossible
   *  to miss behind a drawer. */
  spotlight: boolean;
}) {
  const entity = line?.entity ?? "oj";
  const accent = entityColors[entity];
  const brandColor = line?.brand ? BRAND_COLORS[line.brand] : accent;
  const known = !!contact && !match.ambiguous;

  /* Show WHO is calling, not just their initials — the same face the inbox
     paints. The number that is ringing is itself the strongest identity key
     (a contact record's phone is often formatted differently), so it goes in
     alongside the record's own numbers. This card only mounts while a call is
     live, so the avatar-cache read costs nothing the rest of the day. No lazy
     company resolve: a ringing phone is the wrong moment to start a web
     lookup — a cached logo shows, an unresolved one stays initials. */
  const avatarMap = useResolvedAvatars();
  const resolvedAvatar = known
    ? pickContactAvatar(
        {
          uuid: contact.uuid ?? null,
          email: contact.email,
          phone: contact.phone,
          whatsapp: contact.whatsapp,
          additionalPhones: [
            ...(contact.additionalPhones ?? []),
            { number: fromNumber },
          ],
          company: contact.co ?? null,
        },
        avatarMap,
      )
    : null;
  /* The call is still ringing (not yet answered) — drives the avatar pulse. */
  const ringing = !callLive;

  return (
    <div
      /* z-260 while spotlit — ABOVE the live band's own z-250, because the band
         is what sent the operator here and must not cover the answer. */
      className={`fixed top-4 right-4 ${
        spotlight ? "z-[260]" : "z-[58]"
      } w-[360px] bg-white rounded-lg shadow-xl border border-gray-200 border-l-4 overflow-hidden`}
      style={{
        borderLeftColor: accent,
        animation: spotlight ? "callSpotlight 2s ease-out" : "callIn .25s ease-out",
      }}
      role="dialog"
      aria-label="Incoming call"
    >
      <style>{`
@keyframes callIn{from{transform:translateY(-10px);opacity:0}to{transform:translateY(0);opacity:1}}
@keyframes callPulse{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes callAvatarRing{0%{box-shadow:0 0 0 0 var(--ring-c)}70%{box-shadow:0 0 0 7px transparent}100%{box-shadow:0 0 0 0 transparent}}
@keyframes callSpotlight{0%{box-shadow:0 0 0 0 rgba(220,38,38,.5)}70%{box-shadow:0 0 0 14px rgba(220,38,38,0)}100%{box-shadow:0 0 0 0 rgba(220,38,38,0)}}
      `}</style>

      {/* Header — ringing + the dialed brand line */}
      <div className="flex items-center gap-2 px-4 pt-3 pb-2">
        <span
          className="shrink-0"
          style={{ color: channelMeta.voice.hex, animation: "callPulse 1s ease-in-out infinite" }}
        >
          {channelMeta.voice.icon}
        </span>
        <span className="text-[11px] font-semibold text-gray-700 uppercase tracking-wider">
          {callLive ? "On call" : "Incoming call"}
        </span>
        <span className="flex-1" />
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium" style={{ color: brandColor }}>
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: brandColor }} />
          {line?.label ?? "Unknown line"}
        </span>
        <button
          onClick={onDismiss}
          className="text-gray-300 hover:text-gray-500 transition-colors shrink-0 ml-1"
          aria-label="Dismiss call"
        >
          <CloseIcon />
        </button>
      </div>

      {/* Which line the call came in ON (your side) — labelled so it's never mistaken for
          the caller's number shown in the block below. Shown only when the dialed line
          resolves; an unknown line already reads "Unknown line" in the header. */}
      {line && (
        <div className="px-4 pb-1 text-[10.5px] text-gray-400">
          On your <span className="text-gray-500">{line.label}</span> line{" "}
          <span className="text-gray-300">·</span>{" "}
          <span className="tabular-nums">{line.display}</span>
          {!line.built && <span className="ml-1 text-amber-600">· line not built yet</span>}
        </div>
      )}

      {/* Caller block — avatar + identity */}
      <div className="px-4 py-2 flex items-center gap-2.5">
        <div
          className="relative shrink-0"
          style={{ ["--ring-c"]: `${accent}55` } as CSSProperties}
        >
          {ringing && (
            <span
              className="absolute inset-0 rounded-lg pointer-events-none"
              style={{ animation: "callAvatarRing 1.6s ease-out infinite" }}
              aria-hidden
            />
          )}
          {known ? (
            <ContactAvatar
              photoUrl={contact.photoUrl}
              resolved={resolvedAvatar}
              name={contact.name ?? "Contact"}
              entity={entity}
              size={40}
              rounded="rounded-lg"
              initialsSizeClass="text-[13px]"
            />
          ) : (
            <div
              className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                match.ambiguous ? "bg-amber-50 text-amber-500" : "bg-gray-100 text-gray-400"
              }`}
            >
              {match.ambiguous ? <UsersGlyph /> : <PersonGlyph />}
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          {known ? (
            <>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[15px] font-semibold text-gray-900 leading-tight truncate min-w-0">
                  {contact.name ?? "Contact"}
                </span>
                {contact.vip && (
                  <span className="shrink-0 text-[9px] font-bold rounded px-1.5 py-[1px] border text-amber-700 border-amber-400 bg-amber-50">
                    VIP
                  </span>
                )}
                {typeof contact.stars === "number" && contact.stars > 0 && (
                  <span
                    className="shrink-0 inline-flex items-center gap-0.5 text-amber-500"
                    aria-label={`${contact.stars}-star rating`}
                  >
                    {Array.from({ length: Math.min(3, contact.stars) }).map((_, i) => (
                      <StarIcon key={i} />
                    ))}
                  </span>
                )}
              </div>
              <div className="text-[11.5px] text-gray-500 mt-0.5">
                {[contact.co, contact.city].filter(Boolean).join(" · ") || "—"}
                <span className="text-gray-300"> · </span>
                <CopyableNumber value={fromNumber} onCopy={onCopyNumber} />
              </div>
            </>
          ) : match.ambiguous ? (
            <>
              <div className="text-[14px] font-semibold text-amber-700 leading-tight truncate">
                Multiple contacts match
              </div>
              <div className="text-[11.5px] text-gray-500 mt-0.5">
                <CopyableNumber value={fromNumber} onCopy={onCopyNumber} /> matches{" "}
                {match.candidates.map((c) => c.name).filter(Boolean).join(", ")}
              </div>
            </>
          ) : (
            <>
              <div className="text-[15px] font-semibold text-gray-900 leading-tight truncate">
                Unknown caller
              </div>
              <div className="text-[11.5px] text-gray-500 mt-0.5">
                <CopyableNumber value={fromNumber} onCopy={onCopyNumber} />
                <span className="text-gray-300"> · </span>not in your contacts
              </div>
            </>
          )}
        </div>
      </div>

      {/* Open inquiries (known callers only, and only for operators who may see
          the client track — an internal operator on phone duty gets who's
          calling and which line, but not the commercial thread behind it) */}
      {known && showInquiries && (
        <div className="px-4 pb-2">
          {openInquiries.length === 0 ? (
            <div className="text-[11px] text-gray-400">No open inquiries</div>
          ) : (
            <>
              <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
                {openInquiries.length} open{" "}
                {openInquiries.length === 1 ? "inquiry" : "inquiries"}
              </div>
              <div className="flex flex-col gap-0.5">
                {openInquiries.slice(0, 3).map((d) => (
                  <button
                    key={d.id}
                    onClick={() => onOpenInquiry(d.id)}
                    className="group flex items-center gap-2 text-[11.5px] text-gray-600 text-left rounded px-1.5 -mx-1.5 py-1 hover:bg-gray-50 transition-colors"
                    title="Open this inquiry"
                  >
                    <span className="font-mono text-[10px] text-gray-400 shrink-0">{d.id}</span>
                    <span className="truncate flex-1">{d.title ?? d.contactName ?? "Inquiry"}</span>
                    <span className="text-gray-300 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                      <ChevronRightIcon />
                    </span>
                  </button>
                ))}
                {openInquiries.length > 3 && (
                  <div className="text-[10.5px] text-gray-400 px-1.5">
                    +{openInquiries.length - 3} more
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Actions — in-call controls when a browser call is live, else answer/missed */}
      {callLive ? (
        <InCallControls
          muted={muted}
          connecting={callConnecting}
          startedAt={startedAt}
          onToggleMute={onToggleMute}
          onHangup={onHangup}
        />
      ) : (
        <>
          {/* Unknown line — WHICH company does this call belong to?
              The dialed extension isn't in SPRKS (added to the phone system but
              not here, or a new number). The call still rang, and it can still
              be answered or declined; what cannot happen is filing it under a
              guessed company, which would put a customer's conversation in the
              wrong books permanently. Nothing is pre-selected on purpose. */}
          {needsEntityPick && (
            <div className="px-4 pb-1.5 pt-0.5">
              <div className="flex items-center gap-2">
                <span className="text-[10.5px] text-gray-500 shrink-0">Log under</span>
                <select
                  value={entityPick ?? ""}
                  onChange={(e) =>
                    onPickEntity((e.target.value || null) as "br" | "oj" | "gd" | null)
                  }
                  disabled={busy}
                  className="text-[11px] border border-gray-200 rounded px-1.5 py-1 bg-white text-gray-700 disabled:opacity-50"
                  aria-label="Company to log this call under"
                >
                  <option value="">Pick a company…</option>
                  <option value="br">{ENTITY_META.br.label}</option>
                  <option value="oj">{ENTITY_META.oj.label}</option>
                  <option value="gd">{ENTITY_META.gd.label}</option>
                </select>
              </div>
              {!entityPick && (
                <div className="text-[10px] text-amber-600 leading-snug mt-1">
                  This line isn&rsquo;t set up in SPRKS, so we don&rsquo;t know whose call it is.
                  Pick the company to log it — answering and declining work either way.
                </div>
              )}
            </div>
          )}

          <div className="flex items-center gap-2 px-4 pb-2 pt-1 justify-end">
            <button
              onClick={onMissed}
              disabled={busy || (needsEntityPick && !entityPick)}
              title={
                needsEntityPick && !entityPick
                  ? "Pick the company first — this line isn't set up in SPRKS yet"
                  : undefined
              }
              className="px-2.5 py-1 text-[11px] rounded border border-gray-200 hover:bg-gray-50 text-gray-600 transition-colors disabled:opacity-50"
            >
              Missed
            </button>
            {pickupHere ? (
              /* Never gated: picking up a ringing call is the one thing that
                 must always be one tap away. The log follows once connected —
                 and refuses honestly if the company is still unpicked. */
              <button
                onClick={onAnswerHere}
                disabled={busy}
                className="px-3 py-1.5 bg-emerald-600 text-white rounded-md text-[11px] font-medium hover:bg-emerald-700 transition-colors disabled:opacity-50"
              >
                {busy ? "Connecting…" : "Answer here"}
              </button>
            ) : (
              <button
                onClick={onAnswer}
                disabled={busy || (needsEntityPick && !entityPick)}
                title={
                  needsEntityPick && !entityPick
                    ? "Pick the company first — this line isn't set up in SPRKS yet"
                    : undefined
                }
                className="px-3 py-1.5 bg-gray-900 text-white rounded-md text-[11px] font-medium hover:bg-gray-800 transition-colors disabled:opacity-50"
              >
                {busy ? "Logging…" : known ? "Answer & log" : "Log call"}
              </button>
            )}
          </div>
        </>
      )}

      {/* In-browser pickup failure — the REAL reason (mic blocked / no device / media
          couldn't connect), held past the provider's 1.5s auto-clear so it stays readable,
          with the technical detail beneath for diagnosis. Takes the hint slot so the card
          never says "you can answer here" directly above "couldn't connect". */}
      {!callLive && pickupError ? (
        <div className="px-4 pb-1">
          <div className="text-[10.5px] text-red-600 leading-snug">{pickupError.guidance}</div>
          {pickupError.raw && (
            <div className="text-[9.5px] text-gray-400 mt-0.5 break-words">
              Details: {pickupError.raw}
            </div>
          )}
        </div>
      ) : (
        /* Softphone status hint (honest: "answer on your phone" until provisioned) */
        softphoneHint && (
          <div
            className={`px-4 pb-1 text-[10px] ${softphoneHint.tone === "ok" ? "text-emerald-600" : "text-gray-400"}`}
          >
            {softphoneHint.text}
          </div>
        )
      )}

      {/* Suggest-first footer */}
      <div className="px-4 pb-3 text-[10px] text-gray-400 leading-snug border-t border-gray-100 pt-2">
        Logs the call — SPRKS <span className="text-gray-500">suggests</span> an inquiry, you confirm.
      </div>
    </div>
  );
}
