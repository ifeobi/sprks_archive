/* Carry a merged offer's ANSWERS onto the row that survives.

   Lifted out of offerLedgerRepo (which is a "use client" module) unchanged, so
   the server side can call the identical logic: a certificate arriving for a
   stone that has been living as a spec identity merges two ledger rows exactly
   the way a confirmed duplicate does, and the answers have to travel the same
   way. Two implementations of "move the acceptances" is how a deal's history
   ends up half on a dead row. */

import type { SupabaseClient } from "@supabase/supabase-js";

/** CARRY THE ANSWERS ONTO THE SURVIVOR.

    Merging soft-deletes the duplicate. A soft delete is an UPDATE, so the
    `on delete cascade` on offer_outcome_events.offer_id never fires and every
    acceptance, counter and reply captured against that row keeps pointing at
    an id nothing will ever read again. Two things then go wrong at once: the
    deal's answers vanish from the board, and the next drain — finding no
    answer on the survivor — writes a fresh one, so the same acceptance exists
    twice under two parents.

    An answer the survivor ALREADY carries (same source message, same kind) is
    not moved but voided: it is the same fact read twice, and two rows for it
    would defeat the message-level idempotency the writers depend on.

    Called BEFORE the duplicate is voided, deliberately. If the void then
    fails, the answers are already on the survivor — which is where they
    belong, since both rows describe the same offer — and the retry re-points
    nothing because the duplicate no longer carries any. The reverse order
    would leave them stranded on a dead row on any failure. */
export async function repointOutcomeEvents(
  db: SupabaseClient,
  loserId: string,
  survivorId: string,
): Promise<{ moved: string[]; deduped: string[] }> {
  const { data: mine, error: mineErr } = await db
    .from("offer_outcome_events")
    .select("id, kind, source_message_id")
    .eq("offer_id", loserId)
    .is("deleted_at", null);
  if (mineErr) throw mineErr;
  const rows = (mine ?? []) as { id: string; kind: string; source_message_id: string | null }[];
  if (rows.length === 0) return { moved: [], deduped: [] };

  const { data: theirs, error: theirsErr } = await db
    .from("offer_outcome_events")
    .select("kind, source_message_id")
    .eq("offer_id", survivorId)
    .is("deleted_at", null);
  if (theirsErr) throw theirsErr;
  const held = new Set(
    ((theirs ?? []) as { kind: string; source_message_id: string | null }[]).map(
      (r) => `${r.source_message_id ?? ""}|${r.kind}`,
    ),
  );

  const moved: string[] = [];
  const deduped: string[] = [];
  for (const r of rows) {
    const key = `${r.source_message_id ?? ""}|${r.kind}`;
    if (r.source_message_id && held.has(key)) {
      const { error } = await db
        .from("offer_outcome_events")
        .update({ deleted_at: new Date().toISOString() })
        .eq("id", r.id)
        .is("deleted_at", null);
      if (error) throw error;
      deduped.push(r.id);
      continue;
    }
    const { error } = await db
      .from("offer_outcome_events")
      .update({ offer_id: survivorId })
      .eq("id", r.id)
      .eq("offer_id", loserId)
      .is("deleted_at", null);
    if (error) throw error;
    moved.push(r.id);
    held.add(key);
  }
  return { moved, deduped };
}
