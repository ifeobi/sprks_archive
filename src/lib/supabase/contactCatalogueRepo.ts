/* Browser-side reader/writer for the SHARED contact tag catalogue
   (Phase 1 of briefs/contact-check-page-BUILD-CONTRACT.md).

   The taxonomy layer (src/data/contactTaxonomy.ts) keeps localStorage as a
   fast synchronous cache, but the SERVER row is now the source of truth so
   an operator's catalogue edits are shared across machines and readable by
   the client portal. This repo is that read/write bridge. Fail-soft on
   every path: a network error never throws, so the app falls back to the
   local cache / seed and stays usable offline. */

import { supabase } from "@/lib/supabase/client";
import type { TagTreeNode, ContactType, PersonRole } from "@/data/contactTaxonomy";

export type CatalogueSlice = {
  types?: ContactType[];
  trade?: TagTreeNode[];
  service?: TagTreeNode[];
  roles?: PersonRole[];
};

type Kind = keyof CatalogueSlice;

/** Read every catalogue row present on the server. Absent kinds are simply
    omitted (caller keeps its seed for those). Returns {} on any failure. */
export async function fetchCatalogue(): Promise<CatalogueSlice> {
  try {
    const { data, error } = await supabase()
      .from("contact_tag_catalogue")
      .select("kind, tree");
    if (error || !data) return {};
    const slice: CatalogueSlice = {};
    for (const row of data as { kind: Kind; tree: unknown }[]) {
      if (
        Array.isArray(row.tree) &&
        (row.kind === "trade" || row.kind === "service" || row.kind === "types" || row.kind === "roles")
      ) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        slice[row.kind] = row.tree as any;
      }
    }
    return slice;
  } catch {
    return {};
  }
}

/** Upsert one kind's whole tree to the server. Fire-and-forget; never throws. */
export async function saveCatalogue(
  kind: Kind,
  tree: TagTreeNode[] | ContactType[] | PersonRole[],
): Promise<void> {
  try {
    const { error } = await supabase()
      .from("contact_tag_catalogue")
      .upsert({ kind, tree, updated_at: new Date().toISOString() }, { onConflict: "kind" });
    if (error) console.error(`[contactCatalogueRepo] save ${kind} failed:`, error.message);
  } catch (err) {
    console.error(
      `[contactCatalogueRepo] save ${kind} threw:`,
      err instanceof Error ? err.message : String(err),
    );
  }
}

/** Reset the shared catalogue to seed by deleting all rows (absent row = seed). */
export async function clearCatalogueServer(): Promise<void> {
  try {
    const { error } = await supabase()
      .from("contact_tag_catalogue")
      .delete()
      .in("kind", ["trade", "service", "types", "roles"]);
    if (error) console.error("[contactCatalogueRepo] clear failed:", error.message);
  } catch (err) {
    console.error(
      "[contactCatalogueRepo] clear threw:",
      err instanceof Error ? err.message : String(err),
    );
  }
}
