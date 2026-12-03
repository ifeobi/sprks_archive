/* ═══ Blue / red WRITE stamp — the single create-side definition ═══

   A record is born into the mode it was created in:

       is_blue = explicit value ?? the current official flag

   Children inherit their PARENT's is_blue, never the live mode — so a
   blue cart never births red invoices, and a red parcel never births a
   blue event. Mode is sticky to a document lineage.

   The unified default is BLUE (official): if nothing says otherwise, a
   new record is on the books. Nothing hides by accident; red is always
   deliberate.

   KNOWN LIMIT — partial grants (flagged 2026-07-26, follow-up owed): the
   red-access grant is per company but this stamp only knows the tab-wide
   flag, so an operator granted a subset of their companies (Laurent:
   gd-only) who is in red mode on an UNGRANTED company still stamps red,
   and the dual-book RLS refuses the row — a loud "not saved", never a
   leak. Two reviewed alternatives were deliberately NOT shipped: silently
   re-booking such rows blue leaks intended-private work onto the official
   view (worse), and refusing inside this pure helper throws through ~15
   repo call sites with unaudited catch paths. The real fix is an
   entity-aware mode (readOfficialMode per company), which also needs the
   brand-alias fold (rows carry aa/aj/… while grants hold legal codes) on
   BOTH this side and the RLS side. See
   HANDOFF-red-mode-grant-authority-2026-07-25.md.

   The read-side twin is withBlueScope() in blueScope.ts. */

/** Stamp a new row with the mode it is being created in. An explicit
    is_blue already on the payload always wins. */
export function stampMode<T extends Record<string, unknown>>(
  payload: T,
  official: boolean,
): T & { is_blue: boolean } {
  const explicit = (payload as { is_blue?: boolean }).is_blue;
  return { ...payload, is_blue: explicit ?? official };
}

/** A child record inherits its parent's mode — NOT the live mode. Keeps
    a document lineage (cart → items → invoices → ledger) consistent. */
export function inheritMode<T extends Record<string, unknown>>(
  payload: T,
  parent: { is_blue: boolean },
): T & { is_blue: boolean } {
  return { ...payload, is_blue: parent.is_blue };
}

/** Upsert helper for repos whose single upsert() serves BOTH create and edit.
    The dual-book colour is decided once, at birth, and an edit never re-colours
    it:
      - existing row (exists=true)  → return the row untouched, so its stored
        colour is preserved (is_blue omitted = column left as-is on UPDATE);
      - new row     (exists=false)  → stamp the mode it is being created in.
    A child that should take its parent's colour instead of the ambient mode
    passes inheritMode(row, parent) in the new-row branch (see offersRepo). */
export function stampOnCreate<T extends Record<string, unknown>>(
  row: T,
  exists: boolean,
  official: boolean,
): T {
  return exists ? row : stampMode(row, official);
}
