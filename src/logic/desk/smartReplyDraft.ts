/* ═══ smartReplyDraft — pure helpers for the inbox Smart-Reply flow ═══
   Lifted out of ConversationPanel.tsx to keep that component lean — pure
   functions + constants only, no React state, no side-effects beyond the
   localStorage guard. Mirrors the inbox slim-out (useInboxList / inboxRepo):
   logic lives here, the .tsx stays thin. Behaviour is identical to the
   inline versions these replaced. */

/* Durable "auto-draft already handled" guard (the ✦ Suggested-reply banner).
   A dismissed / accepted suggestion must stay gone across reloads. The
   dismissal can't always be cleared in Supabase (the worker owns the row
   under RLS), so it's persisted here keyed on the inbound / worker-draft
   message id, capped to bound localStorage growth. */
const AUTO_DRAFT_CONSUMED_LS_KEY = "sprks.inbox.autoDraftConsumed";
const AUTO_DRAFT_CONSUMED_CAP = 1000;

export function loadAutoDraftConsumed(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(AUTO_DRAFT_CONSUMED_LS_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    return new Set(
      Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [],
    );
  } catch {
    return new Set();
  }
}

export function persistAutoDraftConsumed(set: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    /* Sets preserve insertion order — keep the most-recent CAP keys. */
    const arr = [...set];
    const capped =
      arr.length > AUTO_DRAFT_CONSUMED_CAP ? arr.slice(-AUTO_DRAFT_CONSUMED_CAP) : arr;
    window.localStorage.setItem(AUTO_DRAFT_CONSUMED_LS_KEY, JSON.stringify(capped));
  } catch {
    /* ignore quota / serialization errors — guard is best-effort */
  }
}

/* Map an inbound message kind → the closest reply chip id, so a surfaced
   worker draft reads as "Suggested reply: <kind>" and carries the chip's
   emoji. Falls back to "ok" at the call site when a kind isn't listed. */
export const AUTO_DRAFT_KIND_TO_CHIP: Record<string, string> = {
  "price-counter": "counter-offer",
  "price-offer": "send-quote",
  "appointment-request": "propose-date",
  "appointment-confirm": "confirm",
  "appointment-decline": "decline",
  "shipping-ack": "confirm-shipping",
  "shipping-arrival": "confirm-shipping",
  "stone-inquiry-with-clear-spec": "send-quote",
  "stone-photos": "send-photos",
  "quote-request": "send-quote",
};

/* Tone heuristic for the draft voice — a retail CLIENT gets the warmer
   retail register; suppliers / dealers / unknown get the terse trade voice. */
export function deriveDraftTone(contact: unknown): "trade" | "retail" {
  if (typeof contact !== "object" || contact === null) return "trade";
  const ct = (contact as { clientType?: string }).clientType;
  return ct === "CLIENT" ? "retail" : "trade";
}
