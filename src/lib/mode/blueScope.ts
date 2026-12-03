/* ═══ Blue / red READ scope — the single filter definition ═══

   Blue (official) → only is_blue = true rows.
   Red            → everything (blue + red). Red is the superset, NOT
                    "red only".

   One rule, two shapes:
   - withBlueScope: for a Supabase filter-builder, so the filter runs in
     the query and pagination + counts stay correct.
   - visibleByMode: for an already-loaded array (event timelines, KPI
     counts) where a round-trip isn't wanted.

   The create-side twin is stampMode() in stampMode.ts. Keep both in
   step: whatever blue means on write, it must mean on read. */

/** Apply the official-mode filter to a Supabase filter-builder.
    Official → .eq("is_blue", true). Red → untouched (the superset). */
export function withBlueScope<Q extends { eq(column: string, value: unknown): Q }>(
  query: Q,
  official: boolean,
): Q {
  return official ? query.eq("is_blue", true) : query;
}

/** The same rule for an in-memory array. The accessor defaults to the
    DB `is_blue` shape, falling back to the UI `isBlue` shape. */
export function visibleByMode<T>(
  rows: T[],
  official: boolean,
  getBlue: (row: T) => boolean | undefined = defaultGetBlue,
): T[] {
  if (!official) return rows;
  return rows.filter((r) => getBlue(r) === true);
}

function defaultGetBlue(row: unknown): boolean | undefined {
  const r = row as { is_blue?: boolean; isBlue?: boolean };
  return r.is_blue ?? r.isBlue;
}
