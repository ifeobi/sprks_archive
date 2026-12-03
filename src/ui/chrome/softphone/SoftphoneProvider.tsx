"use client";
/**
 * SoftphoneProvider — the in-browser extension (Phase B of per-user live-call routing).
 *
 * Holds the SIP client (SimpleUser) in a ref and drives the pure sipSession reducer.
 * Renders a hidden <audio> for the remote call audio. Exposes go-online/offline +
 * answer/hangup/mute so the Settings card + CallerPop can drive + read the softphone.
 *
 * Registration completes when the token route returns `ready` — either an ephemeral
 * short-lived token (preferred, when a provisioner is wired) OR, only under the
 * env-gated inbound-only static mode (SIP_ALLOW_STATIC_BROWSER_CRED, default OFF), the
 * stored SIP password. With neither, the route returns `setup_required`, the softphone
 * lands in that state, and CallerPop shows the "answer on your phone" fallback. This
 * component is mode-neutral: it feeds SIP.js whichever auth password the route returned
 * and only schedules a TTL re-mint for the ephemeral mode (static creds don't expire).
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { useAuth } from "@/lib/supabase/auth";
import { useIncomingCall } from "../IncomingCallProvider";
import { fetchSoftphoneToken, fetchSoftphoneConfig } from "@/lib/softphone/operatorSip";
import type { SetupRequiredReason } from "@/lib/softphone/mintToken";
import {
  evaluateDialEligibility,
  isTrustedGesture,
  type DialBlockReason,
} from "@/lib/softphone/outboundEligibility";
import {
  initialSoftphoneState,
  softphoneReducer,
  type SoftphoneEvent,
  type SoftphoneState,
} from "./sipSession";
import {
  initialOutgoingState,
  outgoingCallReducer,
  outgoingIsActive,
  normalizeDialTarget,
  finalizeOutboundLog,
  type OutgoingCall,
  type OutboundCallFacts,
} from "./outgoingCall";
import { insertOutboundCallAttempt, promoteOutboundCall } from "@/lib/supabase/outboundCallRepo";
import { VOICE_LINES } from "@/data/phone-lines";
import { createSipClient, type SipClientHandle } from "./sipClient";
import { acquireDialLock, acquireDialMutex, dialHeldByOtherTab, hasDialMutex, keepDialMutexAlive, releaseDialLock, releaseDialMutex, stillOwnDialLock, stillOwnDialMutex, RENEW_MS } from "./crossTabDialLock";

/** Every own DID — a call-back to any of these is rejected (never dial ourselves
 *  into a loop; CONTRACT EDGE-1). Module-const: the line map is static config. */
const OWN_LINE_E164S: readonly string[] = VOICE_LINES.map((l) => l.e164);

/** What the Call-back button passes to placeCall. The `event` is the trusted UI
 *  gesture (CONTRACT FORB-1) — placeCall throws without a real one. */
export type PlaceCallOpts = {
  /** The React/native click event — must have isTrusted===true. */
  event: unknown;
  /** Raw callee number to dial (normalized to sip:+E164@domain, EDGE-1). */
  toNumber: string;
  /** The open thread this call logs onto (conversations.id uuid, NOT NULL). */
  conversationUuid: string;
  /** The resolved outbound VoiceLine attribution (INV-6/AC-8). */
  line: { ext: string; e164: string; label: string };
  /** Linked contact name, when known (shown on the pill + logged). */
  contactName?: string;
  /** The originating operator, for the outbound message's sender stamp. */
  sender?: { id?: string | null; name?: string | null; handle?: string | null };
};

export type PlaceCallResult =
  | { ok: true; clientDialId: string }
  | {
      ok: false;
      /** `log_close_failed`: another tab won the line AFTER this one had already
       *  written its attempt row, and closing that row failed — so a call IS
       *  logged and stuck on "Calling…". Distinct from `persist_failed`, which
       *  means nothing was written at all. */
      reason: DialBlockReason | "busy" | "bad_destination" | "persist_failed" | "log_close_failed" | "dial_failed";
      error?: string;
    };

/** Non-secret outbound-dial eligibility for the current operator, read from the
 *  credentials route (`outboundOk` is computed server-side, INV-3). Drives the
 *  Call-back button's gating + tooltip WITHOUT the button needing a network call. */
export type OutboundEligibilityState = {
  /** A softphone extension is set up (not the "no softphone" dead-end). */
  configured: boolean;
  /** Server-computed: this credential is blessed + rotated for outbound. */
  outboundOk: boolean;
  /** SIP domain the destination normalizes against. */
  sipDomain: string;
  /** Service-role attested caller-ID extension — the dial gate requires the
   *  thread's line to match it, so "from <brand>" is never a false claim. */
  callerLineExt: string;
};

export type SoftphoneContextValue = {
  state: SoftphoneState;
  /** The honest reason the softphone can't register (provisioning unconfigured, etc.). */
  setupReason: SetupRequiredReason | null;
  /** Bring the softphone online (fetch a token + register). No-op if already online. */
  goOnline: () => Promise<void>;
  /** Take the softphone offline. */
  goOffline: () => Promise<void>;
  /** Pick up the ringing call in the browser. */
  answer: () => Promise<void>;
  /** Decline a ringing call, or hang up a live one. */
  hangup: () => Promise<void>;
  /** Mute / unmute the local mic. */
  toggleMute: () => void;

  // ── Outbound call-back (Lane B) ─────────────────────────────────────────
  /** The live OUTGOING call (idle when none) — drives OutgoingCallPill. */
  outgoing: OutgoingCall;
  /** Non-secret outbound eligibility (configured + server outboundOk + domain). */
  outboundEligibility: OutboundEligibilityState;
  /**
   * Place an outbound call-back. GUARDED (CONTRACT INV-1/FORB-1/INV-4/FORB-2):
   * requires a TRUSTED gesture (throws otherwise), the softphone registered, the
   * server outbound blessing, and a resolved line; single-flight (one call at a
   * time); AWAITS the attempt-row insert BEFORE the SIP INVITE. There is NO other
   * exported path to a dial — nothing an effect/AI/route/deep-link can call.
   */
  placeCall: (opts: PlaceCallOpts) => Promise<PlaceCallResult>;
  /** Hang up the live outbound call — the take-back for a call (UNDO_STANDARD). */
  hangupOutgoing: () => Promise<void>;
  /** Mute / unmute the outbound call's local mic. */
  toggleOutgoingMute: () => void;
  /** Dismiss a finished outbound call's pill. The only way to clear a "call log
   *  didn't save" note, which deliberately no longer clears itself — the
   *  operator acknowledges it, a 2.5s timer does not. */
  dismissOutgoing: () => void;
  /** Re-read outbound eligibility (e.g. after a Settings save re-blesses). */
  refreshOutboundEligibility: () => Promise<void>;
};

const SoftphoneContext = createContext<SoftphoneContextValue | null>(null);

export function SoftphoneProvider({ children }: { children: React.ReactNode }) {
  const { configured, session } = useAuth();
  const incomingCall = useIncomingCall();
  const [state, dispatch] = useReducer(softphoneReducer, initialSoftphoneState);
  const [setupReason, setSetupReason] = useState<SetupRequiredReason | null>(null);
  /* How many finished calls still have a terminal log write in flight. A COUNT,
     not a flag: two calls ending close together share this, and call A's write
     completing would otherwise clear the guard while B's is still out — letting
     the auto-clear run and B's failure vanish into an idle reducer. */
  const [promotePending, setPromotePending] = useState(0);

  const clientRef = useRef<SipClientHandle | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // Latest IncomingCall context for the SIP→card bridge (read inside SIP delegates
  // built once per goOnline, so reach it through a ref to avoid a stale closure).
  const incomingCallRef = useRef(incomingCall);
  incomingCallRef.current = incomingCall;
  // True when the SOFTPHONE opened the shell ring card (a SIP INVITE with no matching
  // worker voice:ring) — so hangup dismisses only our own card, never a worker one.
  const sipOpenedCardRef = useRef(false);
  // Token-refresh timer (re-mint before the ephemeral SIP token's TTL expires).
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Re-online thunk (goOffline+goOnline) for the refresh timer — set in an effect
  // below so the timer can re-mint without the goOnline "already online" early-return.
  const reonlineRef = useRef<(() => Promise<void>) | null>(null);
  // Generation token: bumped at every goOnline start AND every goOffline. An in-flight
  // async connect whose generation has been superseded (a second goOnline, a goOffline,
  // or unmount) discards the client it built instead of storing a stale/leaked one —
  // closes the TOCTOU between the `clientRef` guard and the two awaits below.
  const genRef = useRef(0);
  const mountedRef = useRef(true);
  // Mirror the call status into a ref so hangup() can branch without re-creating itself.
  const callStatusRef = useRef(state.call.status);
  callStatusRef.current = state.call.status;

  // ── Outbound call-back (Lane B) state ──────────────────────────────────────
  const [outgoingState, dispatchOut] = useReducer(outgoingCallReducer, initialOutgoingState);
  // Sync mirror for the synchronous single-flight check + the refresh-timer guard
  // (must read the LATEST status inside callbacks/awaits, not a stale closure).
  const outgoingStateRef = useRef(outgoingState);
  outgoingStateRef.current = outgoingState;
  // Synchronous single-flight lock — set the instant a dial is committed, before
  // any dispatch/await, so two near-simultaneous placeCall calls (a double-click)
  // can't both pass the status check (CONTRACT EDGE-3/AC-5). The reducer's
  // active-status guard is the second line of defence.
  const outgoingBusyRef = useRef(false);
  // The SHARED half of that lock. The ref above only knows about this tab, and
  // SPRKS is routinely open in several — two tabs could ring the same person at
  // once. This tab's id + a short localStorage lease make the other tabs see it.
  const tabIdRef = useRef<string>("");
  if (!tabIdRef.current) {
    tabIdRef.current =
      typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
  }
  // The immutable dial facts for the CURRENT outbound call — read by the SIP
  // outgoing delegates (answer/end) to promote the exact same log row.
  const outgoingFactsRef = useRef<OutboundCallFacts | null>(null);
  // Epoch ms media was established (set on onOutgoingAnswered) — the ONLY source
  // for a real answered-duration; absent → the call never truly answered (INV-5).
  const outgoingAnsweredAtRef = useRef<number | null>(null);
  // Epoch ms the INVITE actually went out. The "did it ring long enough?"
  // heuristic must measure from HERE, not from when the operator clicked: the
  // dial first awaits the attempt-row insert, so on a slow write a call the
  // provider refused a moment after the INVITE looked "long" and was logged as
  // "no answer" — a ring that never happened, written into the record.
  const outgoingInviteAtRef = useRef<number | null>(null);

  // Non-secret outbound eligibility, read from the credentials route (outboundOk
  // is computed server-side — INV-3). Nothing here is a secret.
  const [outboundEligibility, setOutboundEligibility] = useState<OutboundEligibilityState>({
    configured: false,
    outboundOk: false,
    sipDomain: "sip.phone.systems",
    callerLineExt: "",
  });
  const outboundEligibilityRef = useRef(outboundEligibility);
  outboundEligibilityRef.current = outboundEligibility;
  const registrationRef = useRef(state.registration);
  registrationRef.current = state.registration;
  // Generation counter for the eligibility fetch — a slow response from an older
  // fetch must NEVER overwrite a newer one (finding 3). Only the current gen applies.
  const eligibilityGenRef = useRef(0);

  const refreshOutboundEligibility = useCallback(async () => {
    const myGen = ++eligibilityGenRef.current;
    const res = await fetchSoftphoneConfig();
    // Superseded by a newer fetch (operator/registration change) → drop this one.
    if (!mountedRef.current || eligibilityGenRef.current !== myGen) return;
    if (res.ok) {
      setOutboundEligibility({
        configured: res.config.enabled && !!res.config.sipUsername.trim(),
        outboundOk: res.config.outboundOk === true,
        sipDomain: res.config.sipDomain || "sip.phone.systems",
        callerLineExt: typeof res.config.callerLineExt === "string" ? res.config.callerLineExt : "",
      });
    } else {
      // 401 (not signed in here) or a transient error → fail CLOSED: not eligible.
      setOutboundEligibility((p) => ({ ...p, configured: false, outboundOk: false, callerLineExt: "" }));
    }
  }, []);

  // Remembered failure of the mid-call "answered" promote (finding 10). Cleared
  // when the terminal write later lands; if the terminal write also fails, the
  // OUT_PERSIST_FAILED note covers both.
  const answeredPromoteFailedRef = useRef(false);

  // Settle the ACTIVE outgoing call — the ONE place the final classification +
  // write + state transition happens. Reached three ways: a real SIP hangup
  // (onOutgoingEnded), a teardown mid-call (goOffline / unmount, finding 7), and
  // it is idempotent (clears facts first, so a re-entrant call is a no-op).
  const finishOutgoingCall = useCallback((reason?: string) => {
    const facts = outgoingFactsRef.current;
    if (!facts) return; // no active outgoing call
    const endedAt = Date.now();
    const answeredAtMs = outgoingAnsweredAtRef.current ?? undefined;
    /* Measure the ring window from the confirmed INVITE. No stamp means the
       INVITE was never confirmed sent, so nothing can have rung — a zero-length
       window, which classifies as failed. Never fall back to the dial-request
       time: that includes the attempt-row write and the microphone/SDP/ICE setup
       and would fabricate a "no answer" out of setup latency. */
    const dialedAtMs = outgoingInviteAtRef.current ?? endedAt;
    // Release the single-flight lock + clear the call FIRST so a re-entrant
    // settle (dispose firing onOutgoingEnded after goOffline already settled) is
    // a no-op.
    outgoingBusyRef.current = false;
    releaseDialMutex();
    releaseDialLock(tabIdRef.current);
    outgoingFactsRef.current = null;
    outgoingAnsweredAtRef.current = null;
    outgoingInviteAtRef.current = null;
    // Classify from what we know: answered→duration; never-answered→failed vs
    // no_answer by the ring heuristic (our wrapper can't see 180-Ringing).
    const fin = finalizeOutboundLog({ answeredAtMs, endedAtMs: endedAt, dialedAtMs, failed: false });
    if (mountedRef.current) {
      if (fin.status === "failed") {
        dispatchOut({ type: "DIAL_FAILED", error: reason ?? "The call didn't connect." });
      } else {
        dispatchOut({ type: "DIAL_ENDED", reason, outcome: fin.status });
      }
    }
    // Hold the pill open until this write reports. Otherwise a write slower
    // than the 2.5s auto-clear loses its race: DIAL_CLEARED lands first, the
    // reducer is idle, and the "didn't save" note is dropped on the floor —
    // the exact failure this note exists to report.
    if (mountedRef.current) setPromotePending((n) => n + 1);
    void (async () => {
      const res = await promoteOutboundCall({
        facts,
        status: fin.status,
        ...(answeredAtMs ? { answeredAtIso: new Date(answeredAtMs).toISOString() } : {}),
        endedAtIso: new Date(endedAt).toISOString(),
        ...(typeof fin.durationSec === "number" ? { durationSec: fin.durationSec } : {}),
      });
      if (mountedRef.current) setPromotePending((n) => Math.max(0, n - 1));
      if (res.ok) {
        answeredPromoteFailedRef.current = false; // terminal write landed → clear
      } else if (mountedRef.current) {
        // SCOPED to this call (finding 6) — a late failure never marks a newer call.
        dispatchOut({
          type: "OUT_PERSIST_FAILED",
          clientDialId: facts.clientDialId,
          error: `Call log didn't save — ${res.error ?? "try again"}`,
        });
      }
    })();
  }, []);

  const goOnline = useCallback(async () => {
    // Fast path: already registered. A concurrent in-flight connect (two calls that
    // both see clientRef null before either assigns) is caught by the generation check.
    if (clientRef.current) return;
    const myGen = ++genRef.current;
    dispatch({ type: "REGISTER_REQUESTED" });

    const result = await fetchSoftphoneToken();
    // Superseded by another goOnline / a goOffline / unmount while awaiting the token.
    if (genRef.current !== myGen || !mountedRef.current) return;
    if (result.status !== "ready") {
      if (result.status === "disabled") {
        // Intentionally switched off (not misconfigured) → idle/Off, NOT the
        // "setup pending" state, so Settings/CallerPop read it as Off.
        setSetupReason(null);
        dispatch({ type: "UNREGISTERED" }); // registration → "idle"
        return;
      }
      setSetupReason(result.reason);
      dispatch({ type: "REGISTER_SETUP_REQUIRED" });
      return;
    }

    setSetupReason(null);
    const audio = audioRef.current;
    if (!audio) {
      dispatch({ type: "REGISTER_FAILED", error: "Audio output not ready." });
      return;
    }

    try {
      // Only this generation's client may drive the reducer. A superseded client (a
      // second goOnline, a goOffline, unmount) can still fire delegates while it disposes
      // — e.g. a late onUnregistered would knock the reducer to idle while clientRef
      // already points at the newer, live registration. Gate every callback on myGen.
      const dispatchIfCurrent = (action: SoftphoneEvent) => {
        if (genRef.current === myGen) dispatch(action);
      };
      // Mode-neutral auth password: an ephemeral short-lived token, OR (env-gated
      // static mode) the stored SIP password. The security gate lives server-side;
      // here we just feed SIP.js whichever the route returned.
      const authPassword = result.mode === "static" ? result.secret : result.token;
      const client = await createSipClient(
        {
          wssUrl: result.wssUrl,
          sipUri: result.sipUri,
          authorizationUser: result.authorizationUser,
          authPassword,
          remoteAudio: audio,
        },
        {
          onRegistered: () => dispatchIfCurrent({ type: "REGISTERED" }),
          onUnregistered: () => dispatchIfCurrent({ type: "UNREGISTERED" }),
          // A transient transport drop: reflect it but DON'T dispose the client —
          // SimpleUser auto-reconnects (reconnectionAttempts) and fires onRegistered
          // on recovery. Disposing here would cancel that recovery path.
          onServerDisconnect: (e) =>
            dispatchIfCurrent({ type: "REGISTER_FAILED", error: e ?? "Connection dropped — reconnecting…" }),
          onIncoming: (info) => {
            // Carry the caller identity into the reducer so the answered call can be
            // correlated to the screen-pop it logs against (was dispatched empty).
            dispatchIfCurrent({
              type: "INCOMING_CALL",
              callId: info.callId || undefined,
              fromNumber: info.fromNumber || undefined,
              ext: info.ext,
            });
            // Bridge to the app-shell ring card: a real SIP INVITE must surface the
            // "Answer here" card even when the worker's voice:ring didn't fire for this
            // call (e.g. DIDWW Call Events not active). Only open one when none is
            // showing — if the worker already popped a card, leave it and just let the
            // softphone make pickup live. Track ownership so hangup dismisses only ours.
            if (genRef.current !== myGen) return;
            if (!incomingCallRef.current.incoming && (info.fromNumber || info.callId)) {
              sipOpenedCardRef.current = true;
              incomingCallRef.current.ring({
                fromNumber: info.fromNumber || "Unknown",
                ext: info.ext ?? "",
                callId: info.callId || undefined,
              });
            }
          },
          onCallAnswered: () => dispatchIfCurrent({ type: "MEDIA_ESTABLISHED", startedAt: Date.now() }),
          onCallEnded: (reason) => {
            dispatchIfCurrent({ type: "CALL_ENDED", reason });
            // Clear only a card the softphone itself opened (a worker-originated card
            // is dismissed by the worker's voice:ring "end" via LiveCallRing).
            if (sipOpenedCardRef.current) {
              incomingCallRef.current.dismiss();
              sipOpenedCardRef.current = false;
            }
          },
          // ── OUTGOING call lifecycle (Lane B) ──────────────────────────────
          // Media established on a call WE placed → connected + promote the log
          // to "answered" with the REAL answeredAt (never fabricated — INV-5).
          // The mid-call answered write is AWAITED (finding 10): remember a
          // failure so the terminal write can clear it (or the persist note cover
          // both); never a silent swallow.
          onOutgoingAnswered: () => {
            if (genRef.current !== myGen) return;
            const answeredAt = Date.now();
            outgoingAnsweredAtRef.current = answeredAt;
            dispatchOut({ type: "DIAL_ANSWERED", answeredAt });
            const facts = outgoingFactsRef.current;
            if (facts) {
              void (async () => {
                const r = await promoteOutboundCall({
                  facts,
                  status: "answered",
                  answeredAtIso: new Date(answeredAt).toISOString(),
                });
                if (!r.ok) {
                  answeredPromoteFailedRef.current = true;
                  console.warn("[softphone] outbound 'answered' promote failed:", r.error);
                }
              })();
            }
          },
          // Outgoing call ended (either party) → settle it: classify the outcome,
          // write the final log, transition the pill (EDGE-4/FORB-3). Gated on the
          // live generation so a superseded client's late hangup doesn't settle a
          // newer call (goOffline settles it directly instead).
          onOutgoingEnded: (reason) => {
            if (genRef.current === myGen) finishOutgoingCall(reason);
          },
        },
      );
      // Superseded while connecting → dispose the just-built client, don't store it
      // (prevents a leaked SimpleUser + open WSS registration on unmount/goOffline).
      if (genRef.current !== myGen || !mountedRef.current) {
        void client.dispose();
        return;
      }
      clientRef.current = client;
      // ── Token refresh (EPHEMERAL mode only) ──────────────────────────────
      // The ephemeral SIP token has a TTL; without re-minting, the registration
      // silently dies at expiry (calls stop ringing until reload). Schedule a
      // re-online shortly before expiry — but defer if a call is in progress, since
      // re-registering tears down the SimpleUser. (result.expiresAt from mintToken.)
      // The STATIC credential has no TTL, so there is nothing to refresh — scheduling
      // one would needlessly tear down + rebuild a healthy registration on a timer.
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
      if (result.mode === "ephemeral") {
        const scheduleRefresh = (expiresAt: number) => {
          const delay = Math.max(expiresAt - Date.now() - 60_000, 10_000);
          refreshTimerRef.current = setTimeout(function tick() {
            if (genRef.current !== myGen || !mountedRef.current) return;
            // Defer while ANY call is live — re-registering tears down the
            // SimpleUser (inbound OR the outbound call-back we're placing).
            if (callStatusRef.current !== "none" || outgoingIsActive(outgoingStateRef.current.call.status)) {
              refreshTimerRef.current = setTimeout(tick, 30_000); // busy — retry when idle
              return;
            }
            void reonlineRef.current?.();
          }, delay);
        };
        scheduleRefresh(result.expiresAt);
      }
    } catch (e) {
      if (genRef.current !== myGen) return; // a newer attempt owns the registration now
      // createSipClient disposed itself before throwing, so no dead handle is stored;
      // clear + surface so a later retry (session change / Settings save) can rebuild.
      clientRef.current = null;
      dispatch({ type: "REGISTER_FAILED", error: e instanceof Error ? e.message : "Couldn't register." });
    }
  }, []);

  const goOffline = useCallback(async () => {
    // Settle any active outbound call BEFORE tearing down (finding 7): a
    // settings-save / account-swap mid-call must not strand the pill — write the
    // final log from what's known, transition the pill, release the lock. Done
    // before the gen bump so this settlement counts as the current generation.
    finishOutgoingCall("Softphone went offline — the call ended.");
    genRef.current++; // supersede any in-flight goOnline so it discards its client
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    dispatch({ type: "UNREGISTER_REQUESTED" });
    const client = clientRef.current;
    clientRef.current = null;
    await client?.dispose();
    dispatch({ type: "UNREGISTERED" });
  }, [finishOutgoingCall]);

  const answer = useCallback(async () => {
    dispatch({ type: "ANSWER_REQUESTED" });
    try {
      await clientRef.current?.answer();
    } catch (e) {
      dispatch({ type: "CALL_FAILED", error: e instanceof Error ? e.message : "Couldn't answer." });
    }
  }, []);

  const hangup = useCallback(async () => {
    const wasRinging = callStatusRef.current === "incoming";
    dispatch({ type: "HANGUP_REQUESTED" });
    try {
      if (wasRinging) await clientRef.current?.decline();
      else await clientRef.current?.hangup();
    } catch {
      /* best-effort — the reducer already moved to ending; CALL_ENDED follows */
    }
  }, []);

  const toggleMute = useCallback(() => {
    const next = !state.call.muted;
    dispatch({ type: "SET_MUTE", muted: next });
    clientRef.current?.setMute(next);
  }, [state.call.muted]);

  // ── Outbound call-back (Lane B) ───────────────────────────────────────────
  // The ONE guarded dial path. Nothing else exported can reach SimpleUser.call,
  // so no effect / AI / route / deep-link / retry loop can dial (CONTRACT FORB-1).
  const placeCall = useCallback(async (opts: PlaceCallOpts): Promise<PlaceCallResult> => {
    // 1. Trusted-gesture guard (FORB-1) — THROW without a real click. This is a
    //    programming-contract violation, not a user-facing state, so it throws.
    if (!isTrustedGesture(opts.event)) {
      throw new Error("Call-back must be started by a real click.");
    }
    // 2. Single-flight (EDGE-3/AC-5) — a concurrent dial (double-click) is
    //    rejected synchronously, before any await, using the sync lock + status.
    if (outgoingBusyRef.current || outgoingIsActive(outgoingStateRef.current.call.status)) {
      return { ok: false, reason: "busy" };
    }
    // 2a. Another TAB of this browser is already dialling. Same refusal — the
    //     operator finishes (or hangs up) that call first.
    if (dialHeldByOtherTab(tabIdRef.current)) {
      return { ok: false, reason: "busy" };
    }
    // 2b. INBOUND-session collision (FORB-1) — SimpleUser holds ONE session, so
    //     dialing while an inbound call is ringing/answering/live would tear down
    //     that live call. Refuse; the operator finishes the inbound call first.
    if (
      callStatusRef.current === "incoming" ||
      callStatusRef.current === "answering" ||
      callStatusRef.current === "on_call" ||
      callStatusRef.current === "ending"
    ) {
      return { ok: false, reason: "busy" };
    }
    // 3. INV-1 gates re-checked at call time (the button also gates its enabled
    //    state from the same pure evaluator — defence in depth, AC-1).
    const elig = evaluateDialEligibility({
      configured: outboundEligibilityRef.current.configured,
      registration: registrationRef.current,
      outboundOk: outboundEligibilityRef.current.outboundOk,
      lineResolved: !!opts.line?.ext && !!opts.conversationUuid,
      lineExt: opts.line?.ext,
      callerLineExt: outboundEligibilityRef.current.callerLineExt,
    });
    if (!elig.ok) return { ok: false, reason: elig.reason };
    if (!clientRef.current) return { ok: false, reason: "not_registered" };
    // 4. Destination normalization + own-line rejection (EDGE-1).
    const target = normalizeDialTarget(opts.toNumber, outboundEligibilityRef.current.sipDomain, OWN_LINE_E164S);
    if (!target.ok) return { ok: false, reason: "bad_destination", error: target.reason };

    // 5. Reserve the single-flight slot SYNCHRONOUSLY (before the first await),
    //    in this tab AND across the browser's other tabs.
    outgoingBusyRef.current = true;
    /* The Web Lock is the ATOMIC cross-tab grant — exactly one tab can hold it,
       decided by the browser, not by a read-then-write we could lose. Start it
       here but do NOT add an await before the attempt insert (the insert is the
       contract's first await, PERS-1); its answer is read at 6b, on the far side
       of that same await. The localStorage lease alongside it is what other tabs
       can SEE — a held Web Lock is invisible until you ask for it — and the
       fallback where the API is missing. */
    const dialMutex = acquireDialMutex();
    /* Only stake the visible lease up-front when there is NO real mutex to
       decide it — otherwise a tab that loses the grant leaves its lease behind
       and blocks the tab that won. With Web Locks the lease is written once the
       grant is ours, at 6b. */
    if (!hasDialMutex()) acquireDialLock(tabIdRef.current);
    const clientDialId =
      typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    const startedAtMs = Date.now();
    const facts: OutboundCallFacts = {
      clientDialId,
      ext: opts.line.ext,
      e164: opts.line.e164,
      lineLabel: opts.line.label,
      toNumber: target.e164,
      startedAt: new Date(startedAtMs).toISOString(),
      ...(opts.contactName ? { contactName: opts.contactName } : {}),
    };

    // 6. AWAIT the attempt-row insert BEFORE the INVITE (INV-4/FORB-2/PERS-1). A
    //    persistence failure surfaces and NO INVITE is sent.
    const ins = await insertOutboundCallAttempt({
      conversationUuid: opts.conversationUuid,
      facts,
      senderName: opts.sender?.name ?? null,
      senderHandle: opts.sender?.handle ?? null,
      fromUserId: opts.sender?.id ?? null,
    });
    if (!ins.ok) {
      outgoingBusyRef.current = false;
      releaseDialMutex();
      releaseDialLock(tabIdRef.current);
      return { ok: false, reason: "persist_failed", error: ins.error };
    }

    // 6b. Re-settle the cross-tab lock on the FAR side of that await. Two tabs
    //     clicking in the same instant can both have read "free" and both
    //     written — localStorage has no compare-and-set. By now both writes
    //     have landed, exactly one of us is the stored owner, and the loser
    //     stops here instead of ringing the same person twice. This also
    //     re-takes a lease that expired while a slow insert was in flight.
    const wonMutex = await dialMutex;
    if (wonMutex && hasDialMutex()) acquireDialLock(tabIdRef.current);
    /* ONE election decides it. Requiring the Web Lock winner AND the lease owner
       to be the same tab means two independent races have to agree — and when
       they disagree (A wins the lock, B writes the lease last) BOTH tabs stand
       down and the operator's call simply never happens. Where a real mutex
       exists it is the authority; the lease only arbitrates without one. */
    /* Re-ask, do not trust the earlier yes: the hold watchdog can have handed
       the lock back while this insert was pending, and another tab may own it
       now. */
    const lostTheLine = hasDialMutex()
      ? !wonMutex || !stillOwnDialMutex()
      : !stillOwnDialLock(tabIdRef.current);
    if (lostTheLine) {
      outgoingBusyRef.current = false;
      releaseDialMutex();
      releaseDialLock(tabIdRef.current);
      // The attempt row is already written. Close it, and if that close fails
      // say so — silently discarding it leaves a call sitting on "Calling…"
      // forever for a call whose INVITE was never sent.
      const closed = await promoteOutboundCall({ facts, status: "failed", endedAtIso: new Date().toISOString() });
      if (!closed.ok) {
        return {
          ok: false,
          reason: "log_close_failed",
          error: `Another tab is already dialling; this attempt's log didn't close — ${closed.error ?? "retry"}`,
        };
      }
      return { ok: false, reason: "busy" };
    }

    // 7. Commit the facts + drive the pill, THEN send the INVITE.
    outgoingFactsRef.current = facts;
    outgoingAnsweredAtRef.current = null;
    dispatchOut({
      type: "DIAL_STARTED",
      ctx: {
        clientDialId,
        destinationSipUri: target.sipUri,
        toNumber: target.e164,
        ext: opts.line.ext,
        e164: opts.line.e164,
        lineLabel: opts.line.label,
        conversationUuid: opts.conversationUuid,
        ...(opts.contactName ? { contactName: opts.contactName } : {}),
        startedAt: startedAtMs,
      },
    });
    try {
      await clientRef.current.call(target.sipUri);
      /* Stamp only once call() RESOLVES — that is the first moment we know the
         INVITE actually went out. Stamping before the await would fold in the
         attempt-row write plus microphone acquisition and SDP/ICE generation,
         which on a slow machine is seconds of setup that would then read as
         ringing time and turn a provider rejection into a false "no answer". */
      outgoingInviteAtRef.current = Date.now();
      // INVITE accepted/sent → promote the log to "connecting" (PERS-1). Stays
      // fire-and-forget, but a failure is logged, never silently swallowed (finding 10).
      void promoteOutboundCall({ facts, status: "connecting" }).then((r) => {
        if (!r.ok) console.warn("[softphone] outbound 'connecting' promote failed:", r.error);
      });
      return { ok: true, clientDialId };
    } catch (err) {
      // Couldn't start the call (transport/SIP) → dial FAILED, promote → failed,
      // release the lock. No fabricated "answered" ever (INV-5).
      const message = err instanceof Error ? err.message : String(err);
      dispatchOut({ type: "DIAL_FAILED", error: message });
      outgoingBusyRef.current = false;
      releaseDialMutex();
      releaseDialLock(tabIdRef.current);
      outgoingFactsRef.current = null;
      outgoingInviteAtRef.current = null;
      void promoteOutboundCall({ facts, status: "failed", endedAtIso: new Date().toISOString() });
      return { ok: false, reason: "dial_failed", error: message };
    }
  }, []);

  // Hang up the live outbound call — the TAKE-BACK for placing a call
  // (UNDO_STANDARD: a call has no send-window; ending it is the reversal). On
  // success the reducer moves to "ended" via onOutgoingEnded (which releases the
  // lock). On FAILURE the call is STILL live: surface a retryable note rather
  // than swallowing it silently (finding 8) — clicking Hang up again retries.
  const hangupOutgoing = useCallback(async () => {
    dispatchOut({ type: "OUT_HANGUP_RETRY" }); // clear any prior hangup error
    try {
      await clientRef.current?.hangup();
    } catch (e) {
      dispatchOut({
        type: "OUT_HANGUP_FAILED",
        error: e instanceof Error ? e.message : "Couldn't hang up — retry.",
      });
    }
  }, []);

  const dismissOutgoing = useCallback(() => {
    dispatchOut({ type: "DIAL_CLEARED" });
  }, []);

  const toggleOutgoingMute = useCallback(() => {
    const next = !outgoingStateRef.current.call.muted;
    dispatchOut({ type: "OUT_SET_MUTE", muted: next });
    clientRef.current?.setMute(next);
  }, []);

  // Auto-clear a finished OUTBOUND call shortly after it ends so the pill resets.
  // EXCEPT when the call log failed to save: that note is the only place the
  // operator learns the record is missing, and 2.5s is not long enough to read
  // it — worse, the terminal write is async, so it could land after the clear.
  // A failed log stays on screen until the next dial replaces it.
  useEffect(() => {
    if (outgoingState.call.persistError || promotePending > 0) return;
    if (outgoingState.call.status === "ended" || outgoingState.call.status === "failed") {
      const t = setTimeout(() => dispatchOut({ type: "DIAL_CLEARED" }), 2500);
      return () => clearTimeout(t);
    }
  }, [outgoingState.call.status, outgoingState.call.persistError, promotePending]);

  // Renew the cross-tab lease while a call is up (a 5-minute call outlives the
  // 60s lease), and hand the line back if this tab goes away mid-call.
  // The Web Lock is renewed on the SAME beat: its hold watchdog is a deadline
  // for a stalled dial, not a cap on call length, and without this a live call
  // silently lost the real mutex at t+120s (falling back to lease-only, so the
  // line still looked held while another tab could win the grant).
  useEffect(() => {
    if (!outgoingIsActive(outgoingState.call.status)) return;
    const tabId = tabIdRef.current;
    keepDialMutexAlive();
    const t = setInterval(() => {
      acquireDialLock(tabId);
      keepDialMutexAlive();
    }, RENEW_MS);
    const drop = () => releaseDialLock(tabId);
    window.addEventListener("pagehide", drop);
    return () => {
      clearInterval(t);
      window.removeEventListener("pagehide", drop);
    };
  }, [outgoingState.call.status]);

  // Auto-clear a finished call shortly after it ends so the card resets for the next one.
  useEffect(() => {
    if (state.call.status === "ended" || state.call.status === "failed") {
      const t = setTimeout(() => dispatch({ type: "CALL_CLEARED" }), 1500);
      return () => clearTimeout(t);
    }
  }, [state.call.status]);

  // Pickup watchdog: never sit on "Connecting…" forever. After 20s still "answering",
  // mark the call failed AND tear down the SIP session — a bare CALL_FAILED isn't enough:
  // a late onCallAnswered would otherwise leave live media with no in-call UI (Codex
  // review, 2026-06-25). CALL_FAILED moves us to "failed" first, so the hangup's resulting
  // CALL_ENDED is ignored by the reducer. The effect's own cleanup clears the timer the
  // instant media establishes (→ on_call) or answer() rejects (→ failed), so this fires
  // only on a genuine stall.
  useEffect(() => {
    if (state.call.status !== "answering") return;
    const t = setTimeout(() => {
      // Guard the 20s-boundary race: if media just established (on_call) or the call is
      // already ending/ended in the same tick this timer fired, clearTimeout in the effect
      // cleanup may not have cancelled an already-queued callback — bail so a legitimately
      // connected call isn't falsely failed + torn down (Codex review, 2026-06-25). The
      // reducer's CALL_FAILED does NOT guard against on_call, so this check is load-bearing.
      if (callStatusRef.current !== "answering") return;
      dispatch({ type: "CALL_FAILED", error: "Audio connection timed out." });
      // Relinquish card ownership BEFORE tearing down: hangup() fires onCallEnded, whose
      // cleanup dismisses a softphone-opened screen-pop when sipOpenedCardRef is set —
      // that would yank the card (and its just-set failure reason) out from under the
      // operator (Codex review, 2026-06-25). Clearing it first leaves the card up to read
      // + log; the teardown still prevents a late answer leaving orphaned live media.
      sipOpenedCardRef.current = false;
      void clientRef.current?.hangup();
    }, 20_000);
    return () => clearTimeout(t);
  }, [state.call.status]);

  // Come online automatically for the signed-in operator. Keyed on the auth USER id (not
  // the session object, which Supabase swaps on every token refresh) so a refresh doesn't
  // churn the registration — but an actual operator SWAP rebuilds it: drop the old
  // registration, then register the new operator. (goOnline early-returns on an existing
  // client, so a swap that never passes through null would otherwise keep the previous
  // operator's SIP identity.)
  const authUserId = session?.user?.id ?? null;
  useEffect(() => {
    if (!configured) return;
    if (authUserId) {
      void (async () => {
        await goOffline();
        await goOnline();
      })();
    } else {
      void goOffline();
    }
  }, [configured, authUserId, goOnline, goOffline]);

  // The refresh timer re-mints by re-onlining; keep the thunk current so the timer
  // (built inside goOnline) never holds a stale goOnline/goOffline.
  useEffect(() => {
    reonlineRef.current = async () => {
      await goOffline();
      await goOnline();
    };
  }, [goOnline, goOffline]);

  // Read outbound eligibility (non-secret) for the signed-in operator: on operator
  // change AND once registration lands, so a just-blessed row is picked up without
  // a reload. Fails CLOSED when signed out / not configured (never dial-eligible).
  const isRegistered = state.registration === "registered";
  useEffect(() => {
    if (!configured || !authUserId) {
      setOutboundEligibility((p) => ({ ...p, configured: false, outboundOk: false }));
      return;
    }
    void refreshOutboundEligibility();
  }, [configured, authUserId, isRegistered, refreshOutboundEligibility]);

  // Self-healing card ownership: if the ring card disappears by ANY path (the
  // worker's voice:ring "end", the ring-timeout backstop, or a manual dismiss),
  // drop our ownership flag. Otherwise a stuck flag could make a LATER onCallEnded
  // wrongly dismiss a worker-originated card (Claude review, 2026-06-22).
  useEffect(() => {
    if (!incomingCall.incoming) sipOpenedCardRef.current = false;
  }, [incomingCall.incoming]);

  // Track mounted + dispose on unmount. The generation bump makes any in-flight connect
  // discard the client it builds, so an unmount mid-connect can't leak a SimpleUser.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      // Flip mounted FIRST so finishOutgoingCall skips its (pointless) dispatch on
      // an unmounting component but STILL fires the async final-log write (finding
      // 7) — the record is never stranded even if the session/panel goes away.
      mountedRef.current = false;
      finishOutgoingCall("Session ended — the call ended.");
      genRef.current++;
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
      void clientRef.current?.dispose();
      clientRef.current = null;
    };
  }, [finishOutgoingCall]);

  const value: SoftphoneContextValue = {
    state,
    setupReason,
    goOnline,
    goOffline,
    answer,
    hangup,
    toggleMute,
    outgoing: outgoingState.call,
    outboundEligibility,
    placeCall,
    hangupOutgoing,
    toggleOutgoingMute,
    dismissOutgoing,
    refreshOutboundEligibility,
  };

  return (
    <SoftphoneContext.Provider value={value}>
      {children}
      {/* Hidden sink for the remote call audio (house style: AttachmentCard.tsx). */}
      <audio ref={audioRef} autoPlay className="hidden" />
    </SoftphoneContext.Provider>
  );
}

export function useSoftphone(): SoftphoneContextValue {
  const ctx = useContext(SoftphoneContext);
  if (!ctx) throw new Error("useSoftphone must be used within a SoftphoneProvider");
  return ctx;
}

/** Non-throwing variant for components that may render outside the provider (defensive). */
export function useSoftphoneOptional(): SoftphoneContextValue | null {
  return useContext(SoftphoneContext);
}
