/* ═══ Stone-claim types ═══

   Per briefs/sales-negotiations-hold-release.md.

   Pre-document negotiation claim layer beneath the document-tied holds
   (HLD-PF / HLD-CO / HLD-TRN). A claim binds a stone × contact × claimant
   triple — same stone pitched to two different buyers is normal (two
   parallel claims); same stone pitched to the same buyer by two operators
   is the collision the awareness model surfaces.

   Persists in the `stone_claims` + `stone_claim_actions` Supabase tables
   (migration 0068).
*/

export type EntityCode = "br" | "oj" | "gd";

export type StoneClaimStatus =
  | "active"        // open, expires_at not yet reached
  | "escalated"     // a Pro Forma went out against this claim's contact → folded into HLD-PF
  | "released"      // claimant explicitly released (buyer passed / ghosted / no_longer_fits) or admin revoked
  | "expired";      // last_activity_at + ttl < now()

export type StoneClaimReleaseReason =
  | "buyer_passed"        // explicit "no" from the buyer
  | "buyer_ghosted"       // no response after follow-ups
  | "no_longer_fits"      // claimant decides to drop the pitch
  | "escalated_to_pf"     // a Pro Forma was committed against this claim
  | "escalated_to_sale"   // a Sale was committed (Pro Forma → SLD)
  | "admin_revoked";      // owning-entity admin pulled the claim

export type StoneClaim = {
  id: string;                         // "sc-<ts>-<rnd>"
  stoneId: string;                    // stones.id
  entity: EntityCode;                 // OWNING entity (drives RLS scope)
  claimantOperatorId: string;         // auth.uid() of seller
  claimantName: string;               // display snapshot
  contactId: string;                  // the buyer being pitched
  contactName: string;                // display snapshot
  inquiryId?: string;                 // linked Inquiry if one exists
  ticketId?: string;                  // linked Ticket if one exists
  claimedAt: string;                  // ISO
  lastActivityAt: string;             // ISO — reset by outbound msg / offer / doc / inbound msg / Extend
  expiresAt: string;                  // ISO — precomputed last_activity_at + entity.claim_ttl_hours
  status: StoneClaimStatus;
  releaseReason?: StoneClaimReleaseReason;
  notes?: string;
};

export type StoneClaimActionKind =
  | "created"     // first creation of the claim
  | "overridden"  // another operator pressed Continue anyway through the soft block
  | "revoked"     // owning-entity admin revoked
  | "escalated"   // Pro Forma sent against this claim → status → escalated
  | "expired"     // auto-expire fired
  | "released"    // claimant released with reason
  | "extended"    // Extend button → resets last_activity_at without other activity
  | "nudged";     // T-12h soft nudge fired to claimant

export type StoneClaimActionDetail = {
  // For overridden: who overrode, on which target contact, with what note
  overriderId?: string;
  overriderName?: string;
  overrideContactId?: string;
  overrideContactName?: string;
  situationNote?: string;
  // For escalated / released: pointer to the doc that escalated, or the reason
  targetDocId?: string;
  releaseReason?: StoneClaimReleaseReason;
};

export type StoneClaimAction = {
  id: string;                         // "sca-<ts>-<rnd>"
  claimId: string;
  stoneId: string;                    // denormalised — lets stone-detail timeline fetch without join
  actorId: string;                    // auth.uid()
  actorName: string;                  // display snapshot
  at: string;                         // ISO
  kind: StoneClaimActionKind;
  detail?: StoneClaimActionDetail;
  entity?: EntityCode;
};

/* ═══ Per-entity TTL config ═══

   Default 48h per the brief's locked decision 3. Edited in
   Operations & Settings → Carats policies → Negotiation claims.
   For Phase 1 this is a constant; Phase 7 wires the editable
   per-entity setting.
*/
export const DEFAULT_CLAIM_TTL_HOURS: Record<EntityCode, number> = {
  br: 48,
  oj: 48,
  gd: 48,
};

/* T-12h before expiry, the nudge fires. */
export const CLAIM_NUDGE_LEAD_HOURS = 12;

/* ═══ id generators ═══ */

let scCounter = 0;
let scaCounter = 0;

function nextId(prefix: string, counter: () => number): string {
  return `${prefix}-${Date.now().toString(36)}-${counter().toString(36)}`;
}

export function generateClaimId(): string {
  return nextId("sc", () => ++scCounter);
}

export function generateClaimActionId(): string {
  return nextId("sca", () => ++scaCounter);
}

/* ═══ Derived: compute expires_at from last_activity_at + ttl ═══ */

export function computeExpiresAt(lastActivityAt: string, entity: EntityCode, ttlOverrideHours?: number): string {
  const ttl = ttlOverrideHours ?? DEFAULT_CLAIM_TTL_HOURS[entity];
  const last = new Date(lastActivityAt).getTime();
  return new Date(last + ttl * 60 * 60 * 1000).toISOString();
}

/* ═══ Derived: time-bucket for UI (hours-remaining or "lapsed") ═══ */

export type ClaimExpiryBucket =
  | { kind: "active"; hoursRemaining: number }
  | { kind: "nudge"; hoursRemaining: number }   // < CLAIM_NUDGE_LEAD_HOURS
  | { kind: "due"; hoursRemaining: number }     // < 1
  | { kind: "lapsed"; hoursPast: number };

export function bucketExpiry(claim: StoneClaim, now: Date = new Date()): ClaimExpiryBucket {
  const ms = new Date(claim.expiresAt).getTime() - now.getTime();
  const hours = ms / (60 * 60 * 1000);
  if (hours < 0) return { kind: "lapsed", hoursPast: -hours };
  if (hours < 1) return { kind: "due", hoursRemaining: hours };
  if (hours < CLAIM_NUDGE_LEAD_HOURS) return { kind: "nudge", hoursRemaining: hours };
  return { kind: "active", hoursRemaining: hours };
}
