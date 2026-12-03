"use client";

/* ═══ IncomingCallProvider — transient "a call is ringing" state ═══
   Stage 1 of the voice channel (briefs/voice-channel-in-sprks.md). Holds the
   single in-flight inbound call so the app-shell CallerPop can render. Ephemeral
   only — the durable record is the call LOG written by DeskStore.logInboundCall
   when the operator answers/marks-missed.

   Today the call is fired by the in-app "Simulate call" preview control (no live
   DIDWW yet). When the worker receives real DIDWW call-events (Stage 1 backend),
   it calls `ring(...)` over a realtime channel — the UI below is unchanged. */

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type IncomingCall = {
  /** Stable external call id (DIDWW/worker) — also the log dedupe key. */
  callId: string;
  /** Caller's number, any format. */
  fromNumber: string;
  /** Dialed line extension (e.g. "7200") → resolves brand + legal entity. */
  ext: string;
  startedAt: string;
  status: "ringing";
  /** True when fired by the in-app "Simulate call" preview launcher — flows
      through to the call log so a test call is never mistaken for real history. */
  simulated?: boolean;
};

export type RingArgs = {
  fromNumber: string;
  ext: string;
  callId?: string;
  startedAt?: string;
  simulated?: boolean;
};

type IncomingCallCtx = {
  incoming: IncomingCall | null;
  /** Ring a call. Idempotent on callId — a duplicate event for the same call is
      ignored (a real DIDWW stream resends ring events). */
  ring: (call: RingArgs) => void;
  dismiss: () => void;
};

const Ctx = createContext<IncomingCallCtx | null>(null);

export function IncomingCallProvider({ children }: { children: ReactNode }) {
  const [incoming, setIncoming] = useState<IncomingCall | null>(null);

  const ring = useCallback((call: RingArgs) => {
    setIncoming((prev) => {
      const callId =
        call.callId ?? `CALL-${Date.now().toString(36).toUpperCase()}`;
      if (prev && prev.callId === callId) return prev; // dedupe re-fired event
      return {
        callId,
        fromNumber: call.fromNumber,
        ext: call.ext,
        startedAt: call.startedAt ?? new Date().toISOString(),
        status: "ringing",
        simulated: call.simulated,
      };
    });
  }, []);

  const dismiss = useCallback(() => setIncoming(null), []);

  const value = useMemo<IncomingCallCtx>(
    () => ({ incoming, ring, dismiss }),
    [incoming, ring, dismiss],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useIncomingCall(): IncomingCallCtx {
  const v = useContext(Ctx);
  if (!v) {
    throw new Error("useIncomingCall must be used within IncomingCallProvider");
  }
  return v;
}
