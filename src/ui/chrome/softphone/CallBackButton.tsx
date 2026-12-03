"use client";

/* ═══ CallBackButton — the shared, gated "Call back" control (Lane B) ═════════
   ONE control for every outbound entry point (voice thread header, missed-call
   bubble, contact number). It is a flat bordered mini-button (UI_STANDARDS — NO
   blue hyperlink, NO colored fill), enabled ONLY when every INV-1 gate passes,
   and otherwise DISABLED with a tooltip stating the EXACT missing thing
   (CONTRACT EDGE-2). When enabled it names the line it will call FROM
   ("Call back · from SampleTradingCo").

   It never dials on its own — the click hands the TRUSTED event straight to
   softphone.placeCall (CONTRACT FORB-1). The caller resolves the line, callee
   number, thread uuid, and operator; this control does the gating + dial + the
   honest failure toast. Renders only where the caller places it (voice contexts
   only — WhatsApp calls out are impossible, so no WA caller ever renders one). */

import { useCallback, useState } from "react";
import { useSoftphoneOptional } from "@/ui/chrome/softphone/SoftphoneProvider";
import { useToast } from "@/ui/Toast";
import {
  evaluateDialEligibility,
  dialBlockMessage,
  type DialEligibility,
} from "@/lib/softphone/outboundEligibility";

/** The line a call-back goes out ON (resolved by the caller from the thread's
 *  most recent inbound call payload, or the number's voice thread). */
export type CallBackLine = { ext: string; e164: string; label: string };

export type CallBackTarget = {
  /** Raw callee number to dial (normalized to E.164 before the INVITE). */
  toNumber: string | null | undefined;
  /** The open voice thread this call logs onto (conversations.id uuid, NOT NULL). */
  conversationUuid: string | null | undefined;
  /** The resolved outbound line, or null when it can't be resolved (→ disabled). */
  line: CallBackLine | null | undefined;
  /** Linked contact name, when known. */
  contactName?: string;
  /** The originating operator, for the outbound message's sender stamp. */
  sender?: { id?: string | null; name?: string | null; handle?: string | null };
};

/** Shared dial hook — eligibility (pure) + the guarded dial with an honest toast
 *  on failure. Used by CallBackButton and any bespoke call-back affordance. */
export function useCallBack() {
  const softphone = useSoftphoneOptional();
  const toast = useToast();
  const [dialing, setDialing] = useState(false);

  const registration = softphone?.state.registration ?? "idle";
  const configured = softphone?.outboundEligibility.configured ?? false;
  const outboundOk = softphone?.outboundEligibility.outboundOk ?? false;
  const callerLineExt = softphone?.outboundEligibility.callerLineExt ?? "";

  /** Evaluate the INV-1 gates for a given line/thread/number resolution. */
  const evaluate = useCallback(
    (t: CallBackTarget): DialEligibility => {
      if (!softphone) return { ok: false, reason: "not_configured" };
      const lineResolved = !!t.line?.ext && !!t.conversationUuid && !!t.toNumber?.trim();
      return evaluateDialEligibility({
        configured,
        registration,
        outboundOk,
        lineResolved,
        lineExt: t.line?.ext,
        callerLineExt,
      });
    },
    [softphone, configured, registration, outboundOk, callerLineExt],
  );

  /** Place the call from a TRUSTED gesture. Surfaces failures as toasts; never
   *  throws to the caller (the trusted-gesture throw is caught here). */
  const dial = useCallback(
    async (event: unknown, t: CallBackTarget): Promise<void> => {
      if (!softphone || !t.line || !t.conversationUuid || !t.toNumber) return;
      setDialing(true);
      try {
        const res = await softphone.placeCall({
          event,
          toNumber: t.toNumber,
          conversationUuid: t.conversationUuid,
          line: t.line,
          contactName: t.contactName,
          sender: t.sender,
        });
        if (!res.ok) {
          toast.show(dialFailureMessage(res.reason, res.error), "error");
        } else {
          toast.show(`Calling back · from ${t.line.label}`, "success");
        }
      } catch {
        // isTrustedGesture rejected the event — a programmatic/synthetic trigger.
        toast.show("Call-back must be started by a real click.", "error");
      } finally {
        setDialing(false);
      }
    },
    [softphone, toast],
  );

  return { available: !!softphone, evaluate, dial, dialing };
}

/** Plain-English message for a placeCall failure reason. */
function dialFailureMessage(reason: string, error?: string): string {
  switch (reason) {
    case "busy":
      return "You're already on a call, or an inbound call is live.";
    case "bad_destination":
      if (error === "own_line") return "That's one of your own lines — pick a different number.";
      if (error === "ambiguous_national")
        return "Save this number in international format (+..) to call it.";
      return "That number can't be dialled.";
    case "persist_failed":
      return "Couldn't log the call — nothing was dialled. Try again.";
    case "log_close_failed":
      // A call WAS logged here, unlike persist_failed — saying "nothing was
      // dialled" would send the operator looking for a row that is sitting in
      // the thread reading "Calling…".
      return "Another tab is already on this call — and this attempt's log is stuck. Check the thread.";
    case "dial_failed":
      return "Couldn't start the call. Try again.";
    case "not_configured":
    case "not_registered":
    case "outbound_not_enabled":
    case "line_unknown":
    case "line_mismatch":
      return dialBlockMessage(reason);
    default:
      return "Couldn't place the call-back.";
  }
}

function PhoneOutIcon({ className }: { className?: string }) {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" className={className} aria-hidden="true">
      <path d="M3 3.5c0-.6.5-1 1-1h1.6c.4 0 .8.3.9.7l.6 2c.1.4 0 .8-.3 1l-1 .9a8 8 0 0 0 3.1 3.1l.9-1c.2-.3.6-.4 1-.3l2 .6c.4.1.7.5.7.9V12c0 .6-.4 1-1 1A9.5 9.5 0 0 1 3 3.5Z" />
      <path d="M10 5.5 14 1.5M14 1.5h-3M14 1.5v3" />
    </svg>
  );
}

/** The flat bordered mini-button. `compact` uses the tightest sizing (bubble +
 *  contact-number contexts); the header variant matches the Merge/Copilot
 *  buttons beside it. */
export function CallBackButton({
  target,
  compact,
  labelReady = "Call back",
  className,
}: {
  target: CallBackTarget;
  compact?: boolean;
  labelReady?: string;
  className?: string;
}) {
  const { available, evaluate, dial, dialing } = useCallBack();
  if (!available) return null;

  const elig = evaluate(target);
  const enabled = elig.ok && !dialing;
  const label = enabled ? `${labelReady} · from ${target.line?.label}` : labelReady;
  const title = elig.ok
    ? `Call ${target.contactName?.trim() || target.toNumber} back from your ${target.line?.label} line`
    : dialBlockMessage(elig.reason);

  const size = compact
    ? "px-2 py-1 text-[10px] gap-1"
    : "px-2 py-1 text-[10px] gap-1";

  return (
    <button
      type="button"
      disabled={!enabled}
      title={title}
      onClick={(e) => {
        if (!elig.ok) return;
        // Hand the TRUSTED click event straight to placeCall (FORB-1).
        void dial(e, target);
      }}
      className={`inline-flex items-center rounded border transition-colors ${size} ${
        enabled
          ? "border-gray-200 text-gray-600 hover:bg-gray-50"
          : "border-gray-200 bg-gray-100 text-gray-300 cursor-default"
      } ${className ?? ""}`}
    >
      <PhoneOutIcon />
      {dialing ? "Calling…" : label}
    </button>
  );
}
