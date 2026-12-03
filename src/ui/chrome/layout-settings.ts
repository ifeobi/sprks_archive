/* ═══ LAYOUT → MODULE MAPPING (Settings 3) ═══

   Every active id maps to exactly ONE module id (or null for screens that
   don't get a ⚙ drawer).

   Settings 3 change: dashboards now ALSO get a ⚙ drawer instead of the
   two-tab Overview|Configure pattern. Every screen has a consistent
   settings surface: ⚙ in header → scoped drawer.

   Module ids:
   - "carats"     → diamond singles/parcels
   - "gems"       → colored stones
   - "jewels"     → jewelry production + stock + Jewels dashboard
   - "desk"       → inbox, pipeline, opportunities, appointments, contacts, Sales dashboard
   - "documents"  → order books across entities
   - "entity-br"  → BR dashboard
   - "entity-oj"  → OJ dashboard
   - "entity-gd" → GD dashboard
   - "cockpit"    → group-wide oversight + admin

   Screens that return null show NO ⚙ (accounting ledgers, per-site storefronts,
   admin page — which we'll fold into Cockpit eventually).
*/

export type ModuleId =
  | "carats"
  | "gems"
  | "jewels"
  | "desk"
  | "documents"
  | "entity-br"
  | "entity-oj"
  | "entity-gd"
  | "cockpit"
  | "auctions"
  | "site";

const MODULE_MAP: Record<string, ModuleId | null> = {
  /* ── Entity dashboards — now use ⚙ drawer ── */
  "br-dash": "entity-br",
  "oj-dash": "entity-oj",
  "gd-dash": "entity-gd",
  "sf-dash": "desk",          /* Sales overview = full Desk superset */
  "cockpit": "cockpit",        /* Cockpit = group/admin settings */

  /* ── Desk module screens ── */
  "inbox": "desk",
  /* sf-jobs removed 2026-04-24 — jobs-dissolution plan. */
  "sf-pipe": "desk",
  "sf-opps": "desk",
  "appointments": "desk",
  "contacts": "desk",

  /* ── Carats (BR Diamonds + Lab-grown) ──
     New merged leaf ids from the 2026-05-26 nav restructure (Stock →
     Natural / Lab-Grown, format chosen by the page-level tab row) PLUS the
     legacy br-d and br-l aliases that still resolve in page.tsx routing.
     Both must be mapped or the header settings gear vanishes on the stock
     layouts — the rename orphaned the old-only map (regression fixed). */
  "br-natural": "carats",
  "br-lab": "carats",
  "br-d-s": "carats",
  "br-d-p": "carats",
  "br-l-s": "carats",
  "br-l-p": "carats",

  /* ── Gems ── */
  "br-gems": "gems",
  "br-g-s": "gems",
  "br-g-p": "gems",

  /* ── SampleJewelryCo loose-stone Stock (2026-06-27) — reuses the carats Singles /
     Parcels / Gems screens entity-scoped to OJ, so the ⚙ gear maps to the same
     module drawers as their BR counterparts. The lean gating hides the
     diamond-trading FEATURES on the screen; the settings drawer (catalogs,
     shade options, etc.) is shared config OJ also uses. ── */
  "oj-natural": "carats",
  "oj-lab": "carats",
  "oj-gems": "gems",

  /* ── Jewels sub-screens ── */
  "oj-jew": "jewels",
  "oj-mnt": "jewels",
  "oj-fnd": "jewels",
  "oj-mat": "jewels",
  "oj-met": "jewels",
  "oj-cat": "jewels",
  "oj-prd": "jewels",
  "oj-wo": "jewels",
  /* Equipment asset register — OJ under the jewels drawer, BR under carats
     (matches each entity's stock-screen drawer). */
  "oj-equip": "jewels",
  "br-equip": "carats",

  /* ── Auctions module — its own ⚙ drawer (house defaults). Lots keeps its
     legacy oj-auc id; the four newer surfaces share the same drawer. Was
     wrongly mapped to "jewels" before Auctions was lifted out of OJ. ── */
  "oj-auc": "auctions",
  "auc-overview": "auctions",
  "auc-marketplaces": "auctions",
  "auc-consignments": "auctions",
  "auc-settlement": "auctions",

  /* ── Documents ── */
  "br-docs": "documents",
  "oj-docs": "documents",
  "gd-docs": "documents",

  /* ── Movements — entity drawer hosts pipeline/shipment defaults ── */
  "br-movements": "entity-br",
  "oj-movements": "entity-oj",
  "gd-movements": "entity-gd",

  /* ── GD shop sub-screens ── */
  /* Inventory and Work Orders stay on entity drawer. Requests retired —
     stock transfers live in Movements (IT docs). */
  "gd-inv": "entity-gd",
  "gd-wo": "entity-gd",

  /* ── Accounting ledgers — route to CockpitDrawer (Recon tab auto-selects).
     The settings that matter on a bank/cash/crypto/journal view are
     reconciliation rules, import formats, and chart-of-accounts mapping —
     all of which live in Cockpit. The entity drawer's Identity/Pricing/RFID
     tabs are irrelevant when staring at a transaction ledger. The Books host
     (br-books / oj-books) and the legacy per-ledger ids (kept as deep-link + tab
     targets) all route to Cockpit. */
  "br-books": "cockpit",
  "oj-books": "cockpit",
  "br-bank": "cockpit",
  "br-cash": "cockpit",
  "br-crypto": "cockpit",
  "br-journal": "cockpit",
  "br-recon": "cockpit",
  "oj-bank": "cockpit",
  "oj-cash": "cockpit",
  "oj-crypto": "cockpit",
  "oj-journal": "cockpit",
  "oj-recon": "cockpit",
  "gd-bank": "cockpit",
  "gd-cash": "cockpit",
  "gd-journal": "cockpit",
  "gd-recon": "cockpit",
};

/** Look up the module for the current layout. Returns the module id if the
    screen should show a ⚙ drawer, or null if it shouldn't.
    Handles dynamic per-site ids (oj-site-*, gd-site-*) via pattern match. */
export function getLayoutModule(active: string): ModuleId | null {
  if (MODULE_MAP[active] !== undefined) return MODULE_MAP[active];

  /* Per-site storefronts — open the dedicated SiteDrawer with
     webhook/API/sync/cart/SEO config for THIS site. */
  if (active.startsWith("oj-site-")) return "site";
  if (active.startsWith("gd-site-")) return "site";

  /* Unknown screen — no drawer. */
  return null;
}
