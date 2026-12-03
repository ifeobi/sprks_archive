"use client";

/* ONE answer / decline path for a ringing call — the card and the band share it.
 *
 * A call can now be picked up from two places: the CallerPop card (which knows
 * the caller, their open inquiries, the softphone's real state and the
 * unknown-line company gate) and the live band (which knows the durable event
 * and can claim it before anyone else does). They must not be two
 * implementations of "answer", because the second one would inevitably drift
 * and start writing call logs the first one refuses to write.
 *
 * SO THE CARD OWNS THE ACTIONS AND PUBLISHES THEM. CallerPop registers its own
 * Answer / Decline the moment a call rings and withdraws them when it clears;
 * the band drives exactly those functions. Every guard the card has — the
 * answer-here vs answer-and-log branch, the answered-only-on-real-connect gate,
 * the SIP hangup on Missed, the refusal to log an unknown line under a guessed
 * company — applies identically to a click on the band, because it IS the card's
 * click. The card's own behaviour is untouched (its diff is a registration
 * effect and a spotlight class); nothing was re-implemented.
 *
 * WHY A MODULE STORE AND NOT CONTEXT. IncomingCallProvider sits at the app root,
 * so putting the registration in its context value would re-render the entire
 * application every time the card's `busy` flag flips mid-answer. A tiny
 * external store re-renders only the two components that subscribe.
 *
 * CLAIM BEFORE ACT, ALWAYS. The band's Answer takes the event first and does
 * nothing at all if it loses the race — no answer flow, no navigation, no
 * success toast (FORB-2 / AC-8). Decline needs no claim: refusing a call is not
 * taking it. */

import { useCallback, useSyncExternalStore } from "react";
import { useIncomingCall } from "@/ui/chrome/IncomingCallProvider";
import { useToast } from "@/ui/Toast";
import { requestAppNavigation } from "@/ui/chrome/navBridge";
import {
  callIdOfLiveEvent,
  endCallLiveEventByCallId,
  type LiveEvent,
} from "@/lib/supabase/liveEventsRepo";

/** What the ringing card publishes about the call it is currently showing. The
 *  predicates are functions, not values, so the registration stays stable for
 *  the life of one call and the band reads the truth at CLICK time. */
export type RegisteredCallActions = {
  /** The provider call id this registration is for. */
  callId: string;
  /** Exactly what the card's primary button does (Answer here / Answer & log). */
  answer: () => void;
  /** Exactly what the card's Missed button does (SIP hangup + missed log). */
  decline: () => void;
  /** The unknown-line company gate is still unanswered — the log would refuse. */
  isBlockedByEntityPick: () => boolean;
};

/* ── the registry ─────────────────────────────────────────────────────────── */

let registered: RegisteredCallActions | null = null;
const actionListeners = new Set<() => void>();

function emitActions(): void {
  for (const l of actionListeners) l();
}

/** Publish the ringing card's actions. Returns a withdraw function that only
 *  clears the registration if it is still ours — a remount that registered
 *  before the old cleanup ran must not leave the band with no actions. */
export function registerCallActions(actions: RegisteredCallActions): () => void {
  registered = actions;
  emitActions();
  return () => {
    if (registered === actions) {
      registered = null;
      emitActions();
    }
  };
}

function subscribeActions(onChange: () => void): () => void {
  actionListeners.add(onChange);
  return () => {
    actionListeners.delete(onChange);
  };
}

function actionsSnapshot(): RegisteredCallActions | null {
  return registered;
}

function actionsServerSnapshot(): RegisteredCallActions | null {
  return null;
}

/** The actions of the call the card is showing right now, or null. */
export function useRegisteredCallActions(): RegisteredCallActions | null {
  return useSyncExternalStore(subscribeActions, actionsSnapshot, actionsServerSnapshot);
}

/* ── the spotlight ────────────────────────────────────────────────────────── */

/** How long the card stays raised + pulsing after the band throws to it. */
export const CALL_CARD_SPOTLIGHT_MS = 2_000;

let spotlit = false;
let spotlightTimer: ReturnType<typeof setTimeout> | null = null;
const spotlightListeners = new Set<() => void>();

function emitSpotlight(): void {
  for (const l of spotlightListeners) l();
}

/** Raise the caller card above everything (z-260) and pulse it, briefly.
 *
 *  Used when the band cannot finish the job on its own: the line is unknown, so
 *  the operator has to name the company before anything may be written. Rather
 *  than logging under a guess (which would file a customer in the wrong books
 *  permanently) the band throws the operator at the card that can ask. */
export function spotlightCallCard(): void {
  spotlit = true;
  emitSpotlight();
  if (spotlightTimer) clearTimeout(spotlightTimer);
  spotlightTimer = setTimeout(() => {
    spotlit = false;
    spotlightTimer = null;
    emitSpotlight();
  }, CALL_CARD_SPOTLIGHT_MS);
}

function subscribeSpotlight(onChange: () => void): () => void {
  spotlightListeners.add(onChange);
  return () => {
    spotlightListeners.delete(onChange);
  };
}

function spotlightSnapshot(): boolean {
  return spotlit;
}

function spotlightServerSnapshot(): boolean {
  return false;
}

/** Is the caller card currently spotlit? */
export function useCallCardSpotlight(): boolean {
  return useSyncExternalStore(subscribeSpotlight, spotlightSnapshot, spotlightServerSnapshot);
}

/* ── what the band calls ──────────────────────────────────────────────────── */

/** The honest result of a band action. Nothing here reports success it did not
 *  observe: `lost` means somebody else has the call, `handed-to-card` means the
 *  operator still has one thing to do on the card. */
export type BandCallResult = "answered" | "handed-to-card" | "lost" | "unavailable";

export type LiveCallActions = {
  /** Claim the event, then run the card's own answer. */
  answerCall: (event: LiveEvent) => Promise<BandCallResult>;
  /** End the event as missed and run the card's own decline. No claim needed. */
  declineCall: (event: LiveEvent) => Promise<boolean>;
  /** Claim the chat, then land the operator in the thread. */
  takeChat: (event: LiveEvent) => Promise<"claimed" | "lost">;
};

export function useLiveCallActions(args: {
  /** The queue's atomic claim — the ONLY proof an event is ours. */
  claim: (id: string) => Promise<LiveEvent | null>;
  /** Re-read the queue after a write the RPC wrapper didn't splice in. */
  refresh: () => void;
}): LiveCallActions {
  const { claim, refresh } = args;
  const cardActions = useRegisteredCallActions();
  const { ring } = useIncomingCall();
  const toast = useToast();

  const answerCall = useCallback(
    async (event: LiveEvent): Promise<BandCallResult> => {
      const callId = callIdOfLiveEvent(event);

      /* Claim FIRST. A lost race must produce nothing at all — no answer flow,
         no toast that reads like success, no local removal. The refreshed row
         then shows the operator who actually took it. */
      const won = await claim(event.id);
      if (!won) {
        toast.show("Someone else just took that call.", "warn");
        return "lost";
      }

      if (cardActions && callId && cardActions.callId === callId) {
        if (cardActions.isBlockedByEntityPick()) {
          /* The dialed line isn't in SPRKS, so nothing may be logged until the
             operator says which company it belongs to. Throw them at the card
             that asks — never guess the entity from the band. */
          spotlightCallCard();
          return "handed-to-card";
        }
        cardActions.answer();
        return "answered";
      }

      /* No card on this screen for this call — it escalated to the team and
         this operator's own ring decision said "not yours". Now that they have
         claimed it, pop the real card (caller identity, open inquiries, the
         softphone's answer-here path, the company gate) and spotlight it. The
         band never invents a second, thinner answer flow. */
      if (callId) {
        ring({
          callId,
          fromNumber: event.fromLabel ?? "Unknown",
          ext: event.lineExt ?? "",
          startedAt: event.startedAt ?? undefined,
        });
        spotlightCallCard();
        return "handed-to-card";
      }

      toast.show("Claimed — answer it on the caller card.", "info");
      return "unavailable";
    },
    [cardActions, claim, ring, toast],
  );

  const declineCall = useCallback(
    async (event: LiveEvent): Promise<boolean> => {
      const callId = callIdOfLiveEvent(event);
      /* The card's own decline first — it is the path that hangs up a ringing
         SIP invite and writes the missed-call log. Only fires when the card is
         showing THIS call; a band-only decline still closes the event, which is
         what turns it into an inbox call-back row. */
      if (cardActions && callId && cardActions.callId === callId) cardActions.decline();
      if (!callId) return false;
      const ended = await endCallLiveEventByCallId(callId, "missed");
      /* Re-read either way: the row may have ended between render and click,
         and the band must show what the server says, not what we hoped. */
      refresh();
      return ended !== null;
    },
    [cardActions, refresh],
  );

  const takeChat = useCallback(
    async (event: LiveEvent): Promise<"claimed" | "lost"> => {
      const won = await claim(event.id);
      if (!won) {
        toast.show("Someone else just took that chat.", "warn");
        return "lost";
      }
      if (event.conversationId) {
        /* The same bridge the live-chat notification click uses — it clears the
           chrome's own overlays first, so the operator lands looking at the
           thread and not at a search box. */
        const landed = requestAppNavigation({ kind: "conversation", id: event.conversationId });
        if (!landed) toast.show("It's yours — open the Inbox to reply.", "info");
      } else {
        toast.show("It's yours — open the Inbox to reply.", "info");
      }
      return "claimed";
    },
    [claim, toast],
  );

  return { answerCall, declineCall, takeChat };
}
