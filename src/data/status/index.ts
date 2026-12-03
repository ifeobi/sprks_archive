/* ═══ Status → tone, one directory ═══════════════════════════════════════
   Every SPRKS screen that renders row-level status resolves its
   section-specific status vocabulary to the canonical 7-tone palette
   via a helper in this directory. Consumers then feed the tone into
   one of three visual primitives from src/ui/tokens.ts:

     - statusTextClass  → tinted anchor text (the default pattern)
     - statusBorderClass → left-edge stripe (Jewels inventory only)
     - statusBgClass     → pill / chip / swatch backgrounds

   The canonical palette + the 7-tone StatusTone union live in
   src/ui/tokens.ts. This directory owns the MAPPING — domain status
   → tone — and the human-readable hints that accompany it.

   Reference doc: src/docs/STATUS_SEMANTICS.md (§5 of this index maps
   1:1 to the per-screen tables there).

   Section | file
   --------|---------------------------
   Inbox          | ./inbox.ts
   Appointments   | ./appointments.ts
   Contacts       | ./contacts.ts
   Deals          | ./deals.ts
   Tickets        | ./tickets.ts
   Opportunities  | ./opportunities.ts
   Jobs           | ./jobs.ts
   Orders         | ./orders.ts
   Carats Parcels | ./parcels.ts
   Carats Singles | ./singles.ts
   Gems           | ./gems.ts
   Jewels         | ./jewels.ts
   Work Orders    | ./workorders.ts
   Documents      | ./documents.ts
   Accounting     | ./accounting.ts

   ALL domain → StatusTone mapping MUST go through this directory. Add
   a new file when a new section is built; never re-implement the
   mapping inline. */

export * from "./inbox";
export * from "./appointments";
export * from "./contacts";
export * from "./deals";
export * from "./tickets";
export * from "./opportunities";
export * from "./jobs";
export * from "./orders";
export * from "./parcels";
export * from "./singles";
export * from "./gems";
export * from "./jewels";
export * from "./workorders";
export * from "./documents";
export * from "./accounting";
