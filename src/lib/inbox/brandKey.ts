/* Brand-scoped conversation identity — the SPRKS-UI mirror of the worker's
 * sprks-worker/src/channels/brandKey.ts (origin/main fdb2483, deployed
 * 2026-07-10). The worker owns inbound keying; every UI writer that mints or
 * resolves a conversation must derive the IDENTICAL key, or a walk-in /
 * forward / agent send forks a second thread next to the worker's row for the
 * same customer. Spec: src/docs/briefs/conversation-per-brand-keying.md.
 *
 *   brand_key = <channel>:<brand>:<handle>      (whatsapp + email ONLY)
 *
 * brand = the sending/receiving LINE's home entity, with the OJ storefront
 * override (`credentials.brand` on an oj-homed line — the browser reads the
 * non-secret `data.brand` mirror instead; server code reads credentials).
 * NEW rows write thread_key = brand_key so the legacy UNIQUE constraint stays
 * collision-free when a second brand's thread appears for one handle. Legacy
 * rows keep their 2-segment thread_key with brand_key backfilled (migration
 * 20260710230000); the worker ADOPTS same-brand stragglers on the next inbound.
 *
 * Voice is keyed by legal entity by design (the voice module's purpose is
 * legal separation, not brand display) and livechat is 1:1 storefront→entity —
 * neither can cross-brand-collapse, so they stay on the line-agnostic
 * thread_key path and must NEVER carry a brand_key.
 *
 * This module is pure and isomorphic (no "use client", no supabase import) so
 * inboxRepo (browser), inboxAgentRepo.server (service-role) and DeskStore all
 * share one definition. Do not fork the logic per caller. */

/** The conversations.entity DB allow-list (CHECK, widened by 20260710230000) —
 *  mirror of the worker's STAMPABLE_ENTITIES minus `sd`: the DB still accepts
 *  the retired `sd`, but the UI has no ENTITY_META for it and every read path
 *  already normalizes sd→br (rowToConversation), so treating it as out-of-set
 *  here keeps a legacy value from crashing ENTITY_META[...] lookups. No line
 *  is homed at `sd`, so the worker and UI can never disagree on a real key. */
export const KEYABLE_ENTITIES: ReadonlySet<string> = new Set([
  "br",
  "oj",
  "gd",
  "aa",
  "aj",
  "hd",
  "au",
  "rg",
  "ad",
  "vh",
]);

/** The brand a line stamps on its conversations — mirror of the worker's
 *  resolveOwnerEntity + create-path stampableEntity guard. entityId blank /
 *  whitespace / unset → 'br' (the channel managers' unset default); an
 *  oj-homed line with a brand tag files under that brand. Applies to EMAIL
 *  lines too — worker parity; the whatsapp-only rule in
 *  data/integrations.effectiveBrand is a display/signoff rule, not identity.
 *  Out-of-set results fall back to 'br' exactly like the worker's create path
 *  (a bad config value must never bounce a row off the DB CHECK). */
export function resolveLineBrand(
  entityId: string | null | undefined,
  brandTag?: string | null,
): string {
  const legal = (entityId ?? "").trim().toLowerCase() || "br";
  const tag = (brandTag ?? "").trim().toLowerCase();
  const resolved = legal === "oj" && tag ? tag : legal;
  return KEYABLE_ENTITIES.has(resolved) ? resolved : "br";
}

/** Which channels use brand-scoped keying — ONLY the two where one
 *  counterparty handle can arrive on multiple different-brand lines and
 *  collapse into one drifting row. Mirror of the worker's channelUsesBrandKey. */
export function channelUsesBrandKey(channel: string | null | undefined): boolean {
  return channel === "whatsapp" || channel === "email";
}

/** Does a line (resolved `brand` + legal home `entity_id`) serve a send/create
 *  for `wanted`? The single rule behind bound-mailbox selection:
 *  - "brand" (STRICT, cold-start create): ONLY when the line's brand === wanted.
 *    Creating a new thread must key it deterministically — an "oj" create must
 *    use a plain-oj mailbox, never an aa-tagged one (that would fork it to aa).
 *  - "legal" (existing-thread send): ALSO admit a line whose legal entity_id ===
 *    wanted, so a legacy legal-entity thread ("oj") still reaches its brand-tagged
 *    mailboxes instead of hard-failing "no channel". Callers rank exact-brand first. */
export function lineServesEntity(
  rowBrand: string,
  rowEntity: string,
  wanted: string,
  match: "brand" | "legal",
): boolean {
  if (rowBrand === wanted) return true;
  return match === "legal" && rowEntity === wanted;
}

/** Brand-scoped conversation key. */
export function brandKeyFor(channel: string, brand: string, handle: string): string {
  return `${channel}:${brand}:${handle}`;
}

/** Legacy line-agnostic key — still used to find not-yet-adopted old rows. */
export function legacyThreadKey(channel: string, handle: string): string {
  return `${channel}:${handle}`;
}

/** Normalize a counterparty handle for the conversation key the SAME way the
 *  key writer does, so a reuse/dedup check and the persisted key always agree
 *  on "same handle": phone-ish channels (whatsapp/voice/instagram) reduce to
 *  bare digits (matching the worker's JID/E.164 parse); email + text handles
 *  trim + lowercase. Returns null for an empty handle. Pass a phoneDigits impl
 *  (the caller owns it — keeps this module dependency-free). */
export function keyHandle(
  channel: string,
  raw: string | null | undefined,
  phoneDigits: (v: string) => string,
): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  const phoneish = channel === "whatsapp" || channel === "voice" || channel === "instagram";
  return phoneish ? phoneDigits(v) || null : v.toLowerCase();
}

/** Counterparty handle from EITHER key shape (worker mirror):
 *  `whatsapp:32485888379` → `32485888379`
 *  `whatsapp:aa:32485888379` → `32485888379`
 *  `livechat:livechat:<visitor>` → `livechat:<visitor>`
 *  Phone/email handles never contain ':', so ONLY the brand-keyed channels
 *  (whatsapp/email) carry a brand segment to drop. Every other channel keeps
 *  its full colon-containing tail — livechat's own handle is `livechat:<visitor>`,
 *  and stripping the second segment would collapse two visitors to one identity
 *  in the Combine confirmation. */
export function handleFromKey(key: string): string {
  const parts = key.split(":");
  if (parts.length <= 1) return key;
  if (parts.length === 2) return parts[1]!;
  // 3+ segments: drop the brand (parts[1]) ONLY when parts[0] is brand-keyed;
  // otherwise parts[1] belongs to the handle, not a brand, so keep the full tail.
  return channelUsesBrandKey(parts[0]!) ? parts.slice(2).join(":") : parts.slice(1).join(":");
}
