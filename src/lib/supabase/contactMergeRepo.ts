/* Contact-merge repository — fold one duplicate contact into another.
 *
 * Backend: migration 0158_merge_contacts.sql
 *   merge_contacts(p_winner uuid, p_loser uuid) — one atomic transaction that
 *     re-points every contact reference (discovered from the catalog) loser →
 *     winner, absorbs the loser's distinct email/phone/whatsapp/tags/addresses,
 *     then soft-deletes the loser with a complete audit manifest + winner
 *     provenance. Caller-access gated; never touches the server-owned owner cols.
 *
 * The merge is operator-initiated on two contacts the operator KNOWS are the
 * same person — explicit, preview-confirmed, never automatic. v1 ships NO
 * unmerge (the manifest makes it auditable; an un-merge is a later slice), so the
 * UI must not claim reversibility.
 */

"use client";

import { supabase } from "@/lib/supabase/client";

/* ─── Types ──────────────────────────────────────────────────────────── */

export type MergeTableTouched = { table: string; column: string; moved: number };

export type MergeResult = {
  ok: boolean;
  winner: string;
  loser: string;
  /** Total child rows re-pointed across every table. */
  moved: number;
  tables: MergeTableTouched[];
};

/** Result of folding N losers into one winner (merge_contacts_many, 0162). */
export type MergeManyResult = {
  ok: boolean;
  winner: string;
  losers: string[];
  /** Total child rows re-pointed across every loser. */
  moved: number;
  perLoser: MergeResult[];
};

/** The user-facing history that will move — the big tables, counted for the
 *  preview so the operator sees the weight of what they're folding in. The RPC
 *  re-points the full long tail (auctions / accounting / bank / cadence / …);
 *  these three are what a person reads as "their history". */
export type MergeImpact = {
  conversations: number;
  inquiries: number;
  documents: number;
};

/* ─── mergeContacts ──────────────────────────────────────────────────── */

/** Fold `loserUuid` into `winnerUuid`. Returns the RPC's manifest (total rows
 *  moved + per-table breakdown). Throws on any failure — the whole merge is one
 *  transaction, so a throw means nothing changed. */
export async function mergeContacts(
  winnerUuid: string,
  loserUuid: string,
): Promise<MergeResult> {
  const { data, error } = await supabase().rpc("merge_contacts", {
    p_winner: winnerUuid,
    p_loser: loserUuid,
  });
  if (error) throw new Error(error.message);
  return data as MergeResult;
}

/* ─── previewMergeContacts ───────────────────────────────────────────── */

/** The surviving card a merge would produce — the view-model ContactMergeDrawer
 *  renders. Returned by the server dry-run so the preview shows EXACT merge truth,
 *  including each card's pooled `additionalEmails` / `additionalPhones` (the
 *  "also kept" extras) that the old hand-mirrored TS preview silently dropped. */
export type MergedPreview = {
  name: string;
  co?: string | null;
  city?: string | null;
  flag?: string | null;
  role?: string | null;
  email?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  ents: string[];
  /** Loser contact methods kept as extras (a different one already survived). */
  extraEmails: string[];
  extraPhones: string[];
};

/** Server dry-run of folding `loserUuids` into `winnerUuid` — returns the EXACT
 *  surviving card WITHOUT committing (preview_merge_contacts, 0175). It is a
 *  read-only twin of merge_contacts' STEP-2 absorb rules folded sequentially, so
 *  the preview can never under-count what the real merge keeps. Throws on failure
 *  (e.g. a card the caller can't see) — the drawer falls back to its local
 *  approximation, which is only ever shown for an un-mergeable (not-yet-synced)
 *  card anyway. */
export async function previewMergeContacts(
  winnerUuid: string,
  loserUuids: string[],
): Promise<MergedPreview> {
  const { data, error } = await supabase().rpc("preview_merge_contacts", {
    p_winner: winnerUuid,
    p_losers: loserUuids,
  });
  if (error) throw new Error(error.message);
  // Defensive: a degenerate/empty resolve must fall back to the local preview, never
  // crash the drawer's render (preview.ents.map / .extraEmails.length) before a merge.
  if (!data || typeof data !== "object") {
    throw new Error("preview_merge_contacts returned an empty result");
  }
  return data as MergedPreview;
}

/* ─── unmergeContact ─────────────────────────────────────────────────── */

export type UnmergeResult = {
  ok: boolean;
  loser: string;
  winner: string;
  /** Child cells moved back to the restored card. */
  restored: number;
  /** Cells changed since the merge — left as-is, NOT clobbered. */
  conflicts: number;
  /** Whether the survivor's absorbed fields were rolled back (skipped if its
   *  details were edited or it absorbed another merge since). */
  winnerRestored: boolean;
  /** Tables that couldn't be journaled for reversal (e.g. a per-contact key). */
  unreversible: Array<{ table: string; reason: string }>;
};

/** Undo a merge: restore the archived card `loserUuid` and move its history back
 *  off the survivor (unmerge_contacts, 0163). Only cells still equal to the merge
 *  value are reversed — anything edited since is reported as a conflict, never
 *  clobbered. Throws on failure (nothing changed). */
export async function unmergeContact(loserUuid: string): Promise<UnmergeResult> {
  const { data, error } = await supabase().rpc("unmerge_contacts", { p_loser: loserUuid });
  if (error) throw new Error(error.message);
  return data as UnmergeResult;
}

/* ─── mergeContactsMany ──────────────────────────────────────────────── */

/** Fold several `loserUuids` into `winnerUuid` in ONE atomic transaction
 *  (merge_contacts_many, 0162). Each loser folds via the same verified single
 *  merge; if ANY fails the whole batch rolls back. Throws on failure (nothing
 *  changed). For a single loser, callers can use `mergeContacts` instead. */
export async function mergeContactsMany(
  winnerUuid: string,
  loserUuids: string[],
): Promise<MergeManyResult> {
  const { data, error } = await supabase().rpc("merge_contacts_many", {
    p_winner: winnerUuid,
    p_losers: loserUuids,
  });
  if (error) throw new Error(error.message);
  return data as MergeManyResult;
}

/* ─── countMergeImpact ───────────────────────────────────────────────── */

/** Count the loser's conversations / inquiries / documents so the preview can
 *  say honestly how much history moves. Head-count only (no rows fetched).
 *  Counts are RLS-scoped to the caller; on a count error the lane reads 0 (the
 *  merge still moves everything — this is a display hint, never a gate). */
export async function countMergeImpact(
  loserUuid: string,
  loserLegacyId?: number | null,
): Promise<MergeImpact> {
  /* Count by BOTH the uuid FK AND the integer legacy-mirror column, because the
     repos associate visible history via the legacy mirror — a row may carry only
     contact_legacy_id (uuid NULL), and the merge moves it. Counting just the uuid
     would let the preview claim "no history" when confirm will actually move it.
     Each table keys its contact under its own column names — documents uses
     counterparty_contact_id / counterparty_legacy_id, not contact_id.
     (Codex review-gate P2 round 1 + round 2.) */
  const head = async (table: string, uuidCol: string, legacyCol: string): Promise<number> => {
    const orFilter =
      loserLegacyId != null
        ? `${uuidCol}.eq.${loserUuid},${legacyCol}.eq.${loserLegacyId}`
        : `${uuidCol}.eq.${loserUuid}`;
    const { count, error } = await supabase()
      .from(table)
      .select("id", { count: "exact", head: true })
      .or(orFilter)
      .is("deleted_at", null);
    if (!error) return count ?? 0;
    /* Some tables have no deleted_at — retry without that filter. If the retry
       ALSO errors, THROW rather than fabricate a 0: before an irreversible merge
       the preview must never claim "no history" when the count is actually
       unknown. (Codex review-gate round 4.) */
    const retry = await supabase()
      .from(table)
      .select("id", { count: "exact", head: true })
      .or(orFilter);
    if (retry.error) throw new Error(`countMergeImpact(${table}): ${retry.error.message}`);
    return retry.count ?? 0;
  };
  const [conversations, inquiries, documents] = await Promise.all([
    head("conversations", "contact_id", "contact_legacy_id"),
    head("inquiries", "contact_id", "contact_legacy_id"),
    head("documents", "counterparty_contact_id", "counterparty_legacy_id"),
  ]);
  return { conversations, inquiries, documents };
}

/* ─── countMergeImpactMany ───────────────────────────────────────────── */

/** Sum the history impact across several losers — the combined weight the
 *  multi-merge preview shows ("N conversations … move onto X"). Counts in
 *  parallel; on any count error the whole sum throws (the same honesty rule as
 *  the single-loser count — never claim "no history" when it's unknown). */
export async function countMergeImpactMany(
  losers: Array<{ uuid: string; legacyId?: number | null }>,
): Promise<MergeImpact> {
  const parts = await Promise.all(
    losers.map((l) => countMergeImpact(l.uuid, l.legacyId ?? null)),
  );
  return parts.reduce<MergeImpact>(
    (acc, p) => ({
      conversations: acc.conversations + p.conversations,
      inquiries: acc.inquiries + p.inquiries,
      documents: acc.documents + p.documents,
    }),
    { conversations: 0, inquiries: 0, documents: 0 },
  );
}
