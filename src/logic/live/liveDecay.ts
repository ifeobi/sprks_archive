/* What a live event leaves behind once it is over — the inbox side of the band.
 *
 * The band shows who is waiting NOW. The instant nobody is waiting any more the
 * attention has to land somewhere, or the whole layer is just a light that goes
 * out: a caller nobody reached is a call to RETURN, and a website visitor who
 * gave up is a fact the next person to open that thread must see. That is the
 * decay contract, and this module is its pure half.
 *
 * WHY THIS REPLACES A FILTER CHIP. The old red "Missed calls" chip was a filter,
 * not a queue: no seen state, no way to tick one off, a count that only knew the
 * loaded slice, and a `catch { return [] }` that made a failed query look like
 * an empty inbox. A row that says `Missed call — call back` with a circle to
 * tick is the same information as a queue you can finish.
 *
 * MAPPING IS DELIBERATELY TWO-KEYED. A chat event always carries its
 * conversation (the trigger writes it), so chats map straight through. A CALL
 * event is written the instant the phone rings — before anybody knows which
 * thread it belongs to, and often before the thread exists — so its
 * conversation_id is usually null. Rather than pretend otherwise, a call is
 * matched by the number it came from, through the same resolver the caller card
 * uses. An unmatched number simply produces no row: the missed call is still
 * honestly recorded in the queue, it just has no thread to hang on yet.
 *
 * Framework-free and DB-free so every rule here is unit-testable. */

import type { LiveEvent } from "@/lib/supabase/liveEventsRepo";

/** `4m 12s` / `48s` / `1h 04m`. Null when there is no honest number to show —
 *  a missing waited_ms prints nothing rather than a fabricated "0s". */
export function formatWaited(ms: number | null | undefined): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) return `${mins}m ${String(secs).padStart(2, "0")}s`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${String(mins % 60).padStart(2, "0")}m`;
}

export type DecayLine = {
  /** What the row says. */
  text: string;
  /** `callback` earns the tick-off circle; `stamp` is read-only history. */
  kind: "callback" | "stamp";
};

/** The sub-line an ended event puts on its conversation row.
 *
 *  Only the three outcomes that OWE somebody something produce a line. An
 *  answered call, a chat a human replied to and a chat the AI resolved all end
 *  clean, and a clean end must leave no residue — a stamp on a thread that was
 *  handled properly is noise that trains operators to ignore the real ones. */
export function decayLineFor(event: LiveEvent): DecayLine | null {
  if (event.state !== "ended") return null;

  if (event.kind === "call") {
    if (event.outcome !== "missed") return null;
    /* Already called back — the row is done and says nothing. */
    if (event.resolvedAt) return null;
    return { text: "Missed call — call back", kind: "callback" };
  }

  const waited = formatWaited(event.waitedMs);
  if (event.outcome === "timed_out") {
    return {
      /* "Went unanswered" is what the sweep actually observed: an hour of
         silence. It deliberately does NOT claim the visitor left — nobody saw
         them leave. */
      text: waited ? `Chat went unanswered — visitor waited ${waited}` : "Chat went unanswered",
      kind: "stamp",
    };
  }
  if (event.outcome === "abandoned") {
    return {
      /* Only ever written from a real session-end signal, so this one may say
         the visitor left. */
      text: waited ? `Visitor left — waited ${waited}` : "Visitor left",
      kind: "stamp",
    };
  }
  return null;
}

/** Newest first, by the moment the event ended. Two events on one thread show
 *  the most recent — an older missed call is not new information once a newer
 *  one is already asking to be called back. */
function newer(a: LiveEvent, b: LiveEvent): boolean {
  const at = a.endedAt ? Date.parse(a.endedAt) : Number.NaN;
  const bt = b.endedAt ? Date.parse(b.endedAt) : Number.NaN;
  if (!Number.isFinite(bt)) return true;
  if (!Number.isFinite(at)) return false;
  return at > bt;
}

/** Index ended events by the conversation they belong to.
 *
 *  `resolveByNumber` is how a call finds its thread when the event has no
 *  conversation of its own — the inbox passes its own contact/phone resolver so
 *  this stays free of the desk store. Returning null (unknown caller, no thread
 *  yet) is normal and simply drops the event from the map.
 *
 *  Keys are conversation UUIDs — the same id `live_events.conversation_id`
 *  holds, NOT the legacy CV- id the desk store uses on the client. */
export function indexDecayByConversation(
  events: readonly LiveEvent[],
  resolveByNumber: (fromLabel: string | null) => string | null = () => null,
): Map<string, LiveEvent> {
  const out = new Map<string, LiveEvent>();
  for (const e of events) {
    if (!decayLineFor(e)) continue;
    const convId = e.conversationId ?? (e.kind === "call" ? resolveByNumber(e.fromLabel) : null);
    if (!convId) continue;
    const held = out.get(convId);
    if (!held || newer(e, held)) out.set(convId, e);
  }
  return out;
}
