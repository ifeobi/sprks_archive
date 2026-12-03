/* ═══ displayName — one rule for "is this name real, or a junk stub?" ═══

   A contact's saved name is normally authoritative and beats the raw name a
   channel broadcasts. But imports (a WhatsApp ZIP whose chat title was a
   nickname, an auto-created row keyed only by phone) leave contacts saved
   under a STUB — a single letter ("m"), an emoji ("🐺"), a lone symbol
   ("."), or the bare phone number. When that happens the channel's own
   profile name (WhatsApp pushName / verifiedName — "Mischa Kundel") is the
   BETTER name, and every surface should prefer it.

   `isWeakName` is the shared test. A name is weak when it carries at most one
   Unicode letter — which catches single letters, emoji/symbol-only handles,
   and pure phone numbers (zero letters) in one line, while leaving genuine
   short names ("Co", "NH", "Li") and full names untouched.

   `preferName` picks the winner: a strong saved name wins; otherwise a strong
   broadcast name wins; otherwise fall back to whatever non-empty string we
   have (a stub still beats a bare handle). Callers keep their own
   handle/"Unknown" tail — this only arbitrates name-vs-name. */

const LETTER = /\p{L}/gu;

/** True when `name` is a junk stub that a real channel name should override:
 *  empty, or ≤1 letter (single char, emoji-only, symbol-only, phone number). */
export function isWeakName(name: string | null | undefined): boolean {
  const t = (name ?? "").trim();
  if (!t) return true;
  return (t.match(LETTER)?.length ?? 0) <= 1;
}

/** Best name from an ordered candidate list (highest authority first —
 *  typically: saved contact name, thread sender name, the contact's stored
 *  channel self-names). First STRONG candidate wins; if none is strong, the
 *  first non-empty one (a weak saved stub still beats an empty broadcast).
 *  Returns "" when all are empty — the caller supplies the handle fallback. */
export function preferName(
  ...candidates: Array<string | null | undefined>
): string {
  const trimmed = candidates.map((c) => (c ?? "").trim());
  for (const t of trimmed) if (t && !isWeakName(t)) return t;
  for (const t of trimmed) if (t) return t;
  return "";
}

/** The contact's stored channel self-names ("what they call themselves" —
 *  WhatsApp pushName / email display name), persisted on the contact's data
 *  blob by the worker + the 2026-07-16 backfill. Order: the conversation's
 *  own channel first, then the rest — so a WhatsApp thread prefers the
 *  WhatsApp self-name. */
export function channelSelfNames(
  contact: { channelNames?: Record<string, string> } | null | undefined,
  preferredChannel?: string | null,
): string[] {
  const map = contact?.channelNames;
  if (!map || typeof map !== "object") return [];
  const keys = Object.keys(map);
  keys.sort((a, b) =>
    (a === preferredChannel ? -1 : 0) - (b === preferredChannel ? -1 : 0),
  );
  return keys.map((k) => map[k]).filter((v): v is string => typeof v === "string");
}
