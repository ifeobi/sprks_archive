/* Reconcile match display helpers — turn a raw match into honest reviewer copy.
 *
 * WHY THIS EXISTS (migration 0168 follow-up): 0168 made a contact's SECONDARY
 * email addresses (data.additionalEmails[].address + data.emails[].value)
 * reconcile-matchable — an inbound message from a known person's NON-primary
 * address now resolves to them and is tagged match_reason 'email_exact'. But every
 * reconcile surface displays the contact's PRIMARY email
 * (contacts.email / best_contact_email). So after 0168 the reason ('email_exact')
 * and the visible email can disagree: sender redacted@example.invalid proposed
 * against "Jane" whose shown email is redacted@example.invalid, tagged an exact email match,
 * with nothing explaining WHY. A careful reviewer reads that as a mismatch and may
 * wrongly reject a correct 'certain' match.
 *
 * The address that ACTUALLY matched is already in scope on every surface — it is
 * the inbound sender handle (match_unlinked_conversations returns it as
 * sender_handle; match_contacts was called with it as p_email). For an exact-email
 * hit that handle IS the matched address (the predicate is
 * emails_norm @> array[lower(handle)]). So no DB/RPC change is needed: comparing
 * that handle to the displayed primary email tells us, with certainty, when the hit
 * landed on a secondary address. This module centralises that decision + its
 * wording so every surface phrases it identically.
 *
 * Pure + display-only. The matching itself (0168) is unchanged and proven correct.
 */

/** The address that actually matched, when an exact-email hit landed on one of the
 *  contact's SECONDARY addresses (i.e. NOT the primary/displayed email) — or null
 *  for an ordinary primary-email hit, or any non-exact-email match.
 *
 *  @param matchReason  the match_reason from the matcher ('email_exact' | …).
 *  @param senderHandle the inbound sender's handle — the address that matched.
 *  @param contactEmail the contact's primary / on-card email (what the UI shows).
 */
export function matchedSecondaryEmail(params: {
  matchReason: string | null | undefined;
  senderHandle: string | null | undefined;
  contactEmail: string | null | undefined;
}): string | null {
  if (params.matchReason !== "email_exact") return null;

  const handle = params.senderHandle?.trim();
  const lowerHandle = handle?.toLowerCase();
  // Only an email handle can be a secondary-EMAIL hit. (A phone handle on an
  // 'email_exact' row never happens, but guard anyway — it keeps this total.)
  if (!handle || !lowerHandle || !lowerHandle.includes("@")) return null;

  const primary = params.contactEmail?.trim().toLowerCase();
  // Matched the primary email → ordinary case, nothing to clarify.
  if (primary && primary === lowerHandle) return null;

  // Exact email hit whose matched address is NOT the displayed primary → it landed
  // on a secondary address the contact owns (additionalEmails / data.emails).
  return handle;
}

/** Reviewer-facing tooltip for a secondary-email match. Centralised so every
 *  surface words it identically. `matchedAddress` is matchedSecondaryEmail()'s
 *  return value (the address that actually matched). */
export function secondaryEmailTitle(matchedAddress: string): string {
  return `Exact match on ${matchedAddress} — one of this contact's other saved email addresses, not their main one. That's why it's an exact email match.`;
}

/* ─── Shared-mailbox / switchboard signal (migrations 0169 + 0170) ──────────────
 * An exact email/number owned by MORE THAN this many distinct contacts (info@, an
 * office switchboard, a family gmail) is a shared line, not one person — so the
 * matcher stops treating it as an exact identity (it won't auto-link to anyone).
 * The reconcile surfaces show a note so the operator understands why a known
 * address fell out of the confident lane. Mirror of the DB's DEDUP_MAX_SHARED. */
export const SHARED_MAILBOX_MAX_OWNERS = 4;

/** True when a sender's exact key is owned by enough contacts to count as a shared
 *  line. `owners` is `sender_shared_owners` from the reconcile queue, or the count
 *  from `contact_handle_owner_count` for the banner. */
export function isSharedInbox(owners: number | null | undefined): boolean {
  return (owners ?? 0) > SHARED_MAILBOX_MAX_OWNERS;
}

/** Reviewer-facing tooltip for a shared-line sender. */
export function sharedInboxTitle(owners: number): string {
  return `This address or number is saved on ${owners} different contacts — a shared inbox or switchboard, not one person. It won't auto-match to a single contact; file it on the company, or create/pick the right person by hand.`;
}
