/* Ack-to-shrink memory — which live events THIS operator has already seen.
 *
 * The band can never be dismissed while somebody is waiting (that is the whole
 * point of it), so the only affordance is SHRINK: acknowledge what is on screen
 * and let it collapse to a pill. That acknowledgement is a per-operator, per-
 * browser UI preference, not a fact about the event — nothing here is ever sent
 * to the server, and a colleague's screen is unaffected (PERS-3).
 *
 * THE ENTRY STORES THE STATE IT ACKED, not just the time. A ringing call the
 * operator shrank away is a different thing from that same call once somebody
 * claims it, and from a chat that moves from `waiting` to `ai_holding`. Storing
 * the state alongside the timestamp makes "did this change since I waved it
 * away?" answerable without a second store: a state that no longer matches is
 * simply not acked, so the band comes back on its own.
 *
 * EVERY UNKNOWN FAILS OPEN — corrupt JSON, a legacy string entry, a missing
 * state — all resolve to NOT ACKED, i.e. the band SHOWS. A wrongly-shown band
 * costs a glance; a wrongly-hidden one is a customer nobody answered (EDGE-1).
 *
 * The pure functions take and return plain values so the whole contract is
 * testable without a browser; the thin wrappers underneath are the only code
 * that touches localStorage. */

export const LIVE_ACK_KEY = "sprks.live-ack.v1";
export const LIVE_ACK_EVENT = "sprks:live-ack-change";

/** What was acked, and the state it was in when it was acked. */
export type LiveAckEntry = { at: string; state: string };
export type LiveAckMap = Record<string, LiveAckEntry>;

/** The two fields the ack rule reads — so a test fixture, the band and any
 *  future caller can all use it without a whole LiveEvent. */
export type AckableEvent = { id: string; state: string };

/** Parse the stored map. Anything unreadable becomes an EMPTY map (nothing
 *  acked → everything shows), never a throw.
 *
 *  A bare-string value is the shape PERS-3 first described (`{[id]: iso}`).
 *  It is accepted and read as "acked in an unknown state", which — because an
 *  unknown state can never equal the event's real one — means the band shows it
 *  again once. One extra glance is the right price for never silencing a live
 *  event off a half-migrated store. */
export function parseAcks(raw: string | null | undefined): LiveAckMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: LiveAckMap = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!id) continue;
      if (typeof value === "string") {
        out[id] = { at: value, state: "" };
        continue;
      }
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const v = value as { at?: unknown; state?: unknown };
        out[id] = {
          at: typeof v.at === "string" ? v.at : "",
          state: typeof v.state === "string" ? v.state : "",
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function serializeAcks(map: LiveAckMap): string {
  return JSON.stringify(map);
}

/** Has this operator waved THIS event, in THIS state, away? A state change
 *  since the ack un-acks it automatically — that is the "new information"
 *  rule, and it is why the state is stored at all. */
export function isAcked(map: LiveAckMap, event: AckableEvent): boolean {
  const entry = map[event.id];
  if (!entry) return false;
  return entry.state !== "" && entry.state === event.state;
}

/** Merge acks for `events` into `map` at `atIso`. Pure — returns a new map. */
export function ackEvents(map: LiveAckMap, events: readonly AckableEvent[], atIso: string): LiveAckMap {
  const next: LiveAckMap = { ...map };
  for (const e of events) {
    if (!e.id) continue;
    next[e.id] = { at: atIso, state: e.state };
  }
  return next;
}

/** Drop everything that is no longer open. Without this the store grows for the
 *  life of the browser, and an event id that comes back (it cannot — ids are
 *  uuids) would inherit a stale ack. Called on every write. */
export function pruneAcks(map: LiveAckMap, openIds: Iterable<string>): LiveAckMap {
  const keep = new Set(openIds);
  const next: LiveAckMap = {};
  for (const [id, entry] of Object.entries(map)) {
    if (keep.has(id)) next[id] = entry;
  }
  return next;
}

/* ── browser wrappers ─────────────────────────────────────────────────────── */

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readAcks(): LiveAckMap {
  const s = store();
  if (!s) return {};
  try {
    return parseAcks(s.getItem(LIVE_ACK_KEY));
  } catch {
    return {};
  }
}

function writeAcks(map: LiveAckMap): void {
  const s = store();
  if (s) {
    try {
      s.setItem(LIVE_ACK_KEY, serializeAcks(map));
    } catch {
      /* private mode / quota — the band simply stays expanded, which is the
         safe direction: it can still be shrunk again this session. */
    }
  }
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(LIVE_ACK_EVENT));
  } catch {
    /* ignore */
  }
}

/** Ack every event in `events` and forget anything outside `openIds`. */
export function ackAllEvents(events: readonly AckableEvent[], openIds: Iterable<string>): void {
  const merged = ackEvents(readAcks(), events, new Date().toISOString());
  writeAcks(pruneAcks(merged, openIds));
}

/** Drop every ack — what clicking the shrunk pill does (the band comes back). */
export function clearAcks(): void {
  const s = store();
  if (s) {
    try {
      s.removeItem(LIVE_ACK_KEY);
    } catch {
      /* ignore */
    }
  }
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(LIVE_ACK_EVENT));
  } catch {
    /* ignore */
  }
}

/** Subscribe to ack changes (this tab + cross-tab — shrinking in one tab should
 *  shrink the band in the others; it is the same pair of eyes). */
export function subscribeAcks(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === LIVE_ACK_KEY) onChange();
  };
  window.addEventListener(LIVE_ACK_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(LIVE_ACK_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
