/* Mountings — semi-finished jewelry components (heads, shanks, full mounts, bezels).
   Phase A mock data with events. Phase B: replace with API endpoint. */
/* eslint-disable */

import type { JewelsEvent } from "@/data/jewels-shared";
import {
  mergeCatalog,
  adjustCatalogStock,
  catalogRestoreApplied,
  type CatalogVoidRestores,
} from "@/data/jewels-catalog-store";
import { makeStoneKindRepo } from "@/lib/supabase/makeStoneKindRepo";

export type MountingRecord = {
  id: string;
  type: string;
  style: string;
  metal: string;
  fits: string;
  cost: number;
  sell: number;
  qty: number;
  reorder: number;
  dmdx: string;
  supplier: string;
  weight: string;
  lastOrdered: string;
  events: JewelsEvent[];
  /** Optional photo of the mounting (rides stones.data — no schema change). */
  imageUrl?: string;
  /* ─── Goods In/Out Phase A — paper trail flags ─── */
  pendingOutOn?: string;     // doc this mounting is on as outbound draft
  fromDoc?: string;          // doc this mounting came in on (PI / IT-in)
  lockedByDraft?: boolean;   // locked while on a draft
  /** Once-only marks for void stock restores, keyed `<docNo>#<lineNo>`. A qty
      change is a delta, so this is what stops a retried void from crediting
      the same line's quantity a second time. Rides stones.data on the mirror. */
  voidRestores?: CatalogVoidRestores;
};

export const mountingsData: MountingRecord[] = [
  {
    id: "MT-001", type: "Solitaire Head", style: "Tiffany 6-prong", metal: "18W",
    fits: "1.00–1.20ct Round", cost: 120, sell: 280, qty: 8, reorder: 4,
    dmdx: "Active", supplier: "Hoover & Strong", weight: "2.1g", lastOrdered: "2026-03-10",
    events: [
      { date: "2026-04-09", type: "wo_consumed", detail: "Used in WO26-138 Solitaire Ring", value: "-1", actor: "DT", ref: "WO26-138", refType: "wo" },
      { date: "2026-03-28", type: "wo_consumed", detail: "Used in WO26-125 Art Deco Ring", value: "-1", actor: "DT", ref: "WO26-125", refType: "wo" },
      { date: "2026-03-10", type: "reorder", detail: "Received 6 pcs from Hoover & Strong", value: "+6", actor: "BA" },
      { date: "2026-02-15", type: "price_change", detail: "Sell price updated 260 € → 280 €", value: "280 €", actor: "BA" },
      { date: "2025-11-20", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-002", type: "Solitaire Head", style: "Bezel Round", metal: "18Y",
    fits: "0.80–1.00ct Round", cost: 95, sell: 220, qty: 5, reorder: 3,
    dmdx: "Active", supplier: "Stuller", weight: "2.8g", lastOrdered: "2026-02-22",
    events: [
      { date: "2026-04-05", type: "wo_consumed", detail: "Used in WO26-139 Pendant Design", value: "-1", actor: "MG", ref: "WO26-139", refType: "wo" },
      { date: "2026-02-22", type: "reorder", detail: "Received 4 pcs from Stuller", value: "+4", actor: "BA" },
      { date: "2026-01-10", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-003", type: "Halo Head", style: "Micro-pavé Halo", metal: "18W",
    fits: "1.00–2.00ct Oval/Cushion", cost: 340, sell: 680, qty: 3, reorder: 3,
    dmdx: "Active", supplier: "Stuller", weight: "4.6g", lastOrdered: "2026-03-18",
    events: [
      { date: "2026-04-07", type: "wo_consumed", detail: "Used in WO26-142 Halo Pendant", value: "-1", actor: "DT", ref: "WO26-142", refType: "wo" },
      { date: "2026-03-18", type: "reorder", detail: "Received 3 pcs from Stuller", value: "+3", actor: "BA" },
      { date: "2026-02-01", type: "dmdx", detail: "Published to DMDX — all sites", actor: "CL" },
      { date: "2025-12-05", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-004", type: "Shank", style: "Cathedral Plain", metal: "PT",
    fits: "All heads", cost: 180, sell: 420, qty: 12, reorder: 5,
    dmdx: "Active", supplier: "Rio Grande", weight: "5.4g", lastOrdered: "2026-01-15",
    events: [
      { date: "2026-04-10", type: "wo_consumed", detail: "Used in WO26-134 Eternity Band", value: "-1", actor: "RZ", ref: "WO26-134", refType: "wo" },
      { date: "2026-03-22", type: "wo_consumed", detail: "Used in WO26-130 Batch · 14kY×8", value: "-2", actor: "AC", ref: "WO26-130", refType: "wo" },
      { date: "2026-01-15", type: "reorder", detail: "Received 10 pcs from Rio Grande", value: "+10", actor: "BA" },
      { date: "2025-10-01", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-005", type: "Shank", style: "Pavé Eternity", metal: "18W",
    fits: "All heads", cost: 290, sell: 580, qty: 4, reorder: 4,
    dmdx: "Pending", supplier: "Hoover & Strong", weight: "3.8g", lastOrdered: "2026-03-05",
    events: [
      { date: "2026-04-11", type: "dmdx", detail: "Queued for DMDX push", actor: "CL" },
      { date: "2026-04-02", type: "wo_consumed", detail: "Used in WO26-140 Tennis Bracelet", value: "-1", actor: "DT", ref: "WO26-140", refType: "wo" },
      { date: "2026-03-05", type: "reorder", detail: "Received 3 pcs from Hoover & Strong", value: "+3", actor: "BA" },
      { date: "2025-11-15", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-006", type: "Full Mount", style: "3-stone Classic", metal: "PT",
    fits: "1.00ct center + 2×0.30ct sides", cost: 520, sell: 1100, qty: 2, reorder: 2,
    dmdx: "Active", supplier: "Rio Grande", weight: "8.2g", lastOrdered: "2026-02-10",
    events: [
      { date: "2026-03-30", type: "wo_consumed", detail: "Used in WO26-125 Art Deco Ring", value: "-1", actor: "DT", ref: "WO26-125", refType: "wo" },
      { date: "2026-02-10", type: "reorder", detail: "Received 2 pcs from Rio Grande", value: "+2", actor: "BA" },
      { date: "2026-01-20", type: "price_change", detail: "Sell price updated 980 € → 1100 €", value: "1.100 €", actor: "BA" },
      { date: "2025-09-10", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-007", type: "Bezel", style: "Bezel Oval", metal: "18Y",
    fits: "0.70–1.50ct Oval", cost: 145, sell: 340, qty: 0, reorder: 3,
    dmdx: "Active", supplier: "Stuller", weight: "3.1g", lastOrdered: "2026-01-20",
    events: [
      { date: "2026-04-08", type: "wo_consumed", detail: "Used in WO26-139 Pendant Design (last piece)", value: "-1", actor: "MG", ref: "WO26-139", refType: "wo" },
      { date: "2026-03-15", type: "wo_consumed", detail: "Used in custom order", value: "-1", actor: "DT" },
      { date: "2026-01-20", type: "reorder", detail: "Received 2 pcs from Stuller", value: "+2", actor: "BA" },
      { date: "2025-10-15", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-008", type: "Halo Head", style: "Hidden Halo", metal: "18W",
    fits: "1.00–1.50ct Round/Oval", cost: 280, sell: 560, qty: 6, reorder: 3,
    dmdx: "Active", supplier: "Hoover & Strong", weight: "3.9g", lastOrdered: "2026-03-25",
    events: [
      { date: "2026-04-06", type: "wo_consumed", detail: "Used in WO26-142 Halo Pendant", value: "-1", actor: "DT", ref: "WO26-142", refType: "wo" },
      { date: "2026-03-25", type: "reorder", detail: "Received 4 pcs from Hoover & Strong", value: "+4", actor: "BA" },
      { date: "2026-01-05", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-009", type: "Shank", style: "Split Shank Pavé", metal: "PT",
    fits: "All heads", cost: 360, sell: 720, qty: 2, reorder: 3,
    dmdx: "Active", supplier: "Rio Grande", weight: "6.1g", lastOrdered: "2026-02-28",
    events: [
      { date: "2026-04-03", type: "wo_consumed", detail: "Used in WO26-134 Eternity Band", value: "-1", actor: "RZ", ref: "WO26-134", refType: "wo" },
      { date: "2026-02-28", type: "reorder", detail: "Received 2 pcs from Rio Grande", value: "+2", actor: "BA" },
      { date: "2025-12-10", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-010", type: "Solitaire Head", style: "Classic 4-prong", metal: "18R",
    fits: "0.50–1.00ct Round", cost: 105, sell: 250, qty: 7, reorder: 4,
    dmdx: "Active", supplier: "Stuller", weight: "1.9g", lastOrdered: "2026-03-12",
    events: [
      { date: "2026-04-01", type: "wo_consumed", detail: "Used in WO26-130 Batch rose items", value: "-2", actor: "AC", ref: "WO26-130", refType: "wo" },
      { date: "2026-03-12", type: "reorder", detail: "Received 5 pcs from Stuller", value: "+5", actor: "BA" },
      { date: "2026-01-18", type: "dmdx", detail: "Published to DMDX — all sites", actor: "CL" },
      { date: "2025-11-01", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-011", type: "Bezel", style: "Tension Set", metal: "18W",
    fits: "0.50–0.80ct Princess/Asscher", cost: 210, sell: 460, qty: 0, reorder: 2,
    dmdx: "Not Listed", supplier: "Hoover & Strong", weight: "4.3g", lastOrdered: "2025-09-10",
    events: [
      { date: "2026-02-20", type: "dmdx", detail: "Removed from DMDX — low demand", actor: "CL" },
      { date: "2026-01-05", type: "wo_consumed", detail: "Last piece used in custom order", value: "-1", actor: "DT" },
      { date: "2025-09-10", type: "reorder", detail: "Received 2 pcs from Hoover & Strong", value: "+2", actor: "BA" },
      { date: "2025-06-15", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-012", type: "Halo Head", style: "French-set Halo", metal: "PT",
    fits: "1.50–3.00ct Cushion/Radiant", cost: 480, sell: 960, qty: 1, reorder: 2,
    dmdx: "Active", supplier: "Rio Grande", weight: "5.8g", lastOrdered: "2026-01-28",
    events: [
      { date: "2026-04-11", type: "wo_consumed", detail: "Used in VIP custom order (Maria K.)", value: "-1", actor: "DT" },
      { date: "2026-01-28", type: "reorder", detail: "Received 2 pcs from Rio Grande", value: "+2", actor: "BA" },
      { date: "2025-12-01", type: "price_change", detail: "Sell price updated 880 € → 960 €", value: "960 €", actor: "BA" },
      { date: "2025-08-20", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-013", type: "Shank", style: "Knife Edge", metal: "18W",
    fits: "All heads", cost: 140, sell: 320, qty: 15, reorder: 6,
    dmdx: "Active", supplier: "Hoover & Strong", weight: "3.2g", lastOrdered: "2026-03-20",
    events: [
      { date: "2026-04-09", type: "wo_consumed", detail: "Used in WO26-138 Solitaire Ring", value: "-1", actor: "DT", ref: "WO26-138", refType: "wo" },
      { date: "2026-03-20", type: "reorder", detail: "Received 8 pcs from Hoover & Strong", value: "+8", actor: "BA" },
      { date: "2025-10-10", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-014", type: "Full Mount", style: "Comfort Fit Band", metal: "14Y",
    fits: "N/A — complete band", cost: 85, sell: 190, qty: 18, reorder: 8,
    dmdx: "Active", supplier: "Stuller", weight: "4.5g", lastOrdered: "2026-03-01",
    events: [
      { date: "2026-04-04", type: "wo_consumed", detail: "Used in WO26-130 Batch · 14kY×8", value: "-3", actor: "AC", ref: "WO26-130", refType: "wo" },
      { date: "2026-03-01", type: "reorder", detail: "Received 12 pcs from Stuller", value: "+12", actor: "BA" },
      { date: "2025-09-01", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-015", type: "Shank", style: "V-Shank Contour", metal: "18W",
    fits: "Pear/Marquise heads", cost: 195, sell: 420, qty: 3, reorder: 4,
    dmdx: "Pending", supplier: "Rio Grande", weight: "3.5g", lastOrdered: "2026-02-05",
    events: [
      { date: "2026-04-12", type: "dmdx", detail: "Queued for DMDX push", actor: "CL" },
      { date: "2026-03-28", type: "wo_consumed", detail: "Used in custom pear ring", value: "-1", actor: "DT" },
      { date: "2026-02-05", type: "reorder", detail: "Received 3 pcs from Rio Grande", value: "+3", actor: "BA" },
      { date: "2025-11-20", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
  {
    id: "MT-016", type: "Halo Head", style: "Cathedral Halo", metal: "PT",
    fits: "2.00–4.00ct Round/Cushion", cost: 620, sell: 1250, qty: 0, reorder: 2,
    dmdx: "Active", supplier: "Rio Grande", weight: "7.4g", lastOrdered: "2025-12-15",
    events: [
      { date: "2026-03-10", type: "wo_consumed", detail: "Last piece used in VIP commission", value: "-1", actor: "DT" },
      { date: "2025-12-15", type: "reorder", detail: "Received 1 pc from Rio Grande", value: "+1", actor: "BA" },
      { date: "2025-12-01", type: "price_change", detail: "Sell price updated 1.100 € → 1.250 €", value: "1.250 €", actor: "BA" },
      { date: "2025-07-01", type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  },
];

/* ─── Effective catalog (seed + persisted operator edits) ───
   The static-seed consumers (Cockpit cost/count, DraftCard low-stock,
   OjDashboard out-of-stock, Spotlight search, OrderItemDrawer, the
   draftDocumentStore commit/void path) read THIS, not the raw `mountingsData`,
   so a catalog edit in the Mountings section reaches them in demo/offline
   mode. Render consumers gate behind `useJewelsCatalogs()` (hydration-safe +
   re-render); event-handler consumers (draftDocumentStore) call it directly.
   The KEY is the single source of truth shared with the Mountings edit screen
   so the two can never drift. SSR-safe — returns the seed on the server. */
export const MOUNTINGS_OVERRIDES_KEY = "sprks.jewels-mountings-overrides.v1";

export function getMountings(): MountingRecord[] {
  return mergeCatalog(MOUNTINGS_OVERRIDES_KEY, mountingsData);
}

/** Apply a counted-stock delta (+receive / −sell / ±reversal) and an optional
    history event to one mounting, routing it through the persisted override
    store instead of mutating the `mountingsData` seed const. Returns the
    merged record for the Supabase mirror, or null if the id is unknown (gate
    on the result the way the old code gated on `idx >= 0`). */
export function applyMountingStockDelta(
  id: string,
  qtyDelta: number,
  event?: JewelsEvent,
  voidMarker?: string,
): MountingRecord | null {
  return adjustCatalogStock(MOUNTINGS_OVERRIDES_KEY, mountingsData, id, qtyDelta, event, voidMarker);
}

/** Has this document line's void restore already moved this mounting's qty?
    Asked BEFORE the delta so the void can report the line as already-restored
    instead of restoring it twice. */
export function mountingRestoreApplied(id: string, marker: string): boolean {
  return catalogRestoreApplied(MOUNTINGS_OVERRIDES_KEY, mountingsData, id, marker);
}

/* ─── Supabase mirror layer (kind='mounting' in the stones table) ───
   Semi-finished components (heads, shanks, bezels) ride the universal
   stones table. Full MountingRecord round-trips through stones.data. */

/* The four Supabase mirror wrappers now come from the shared factory
   (src/lib/supabase/makeStoneKindRepo) — only the kind + the row maps differ.
   Findings adopt the same factory; materials keeps a bespoke upsert (composite
   category+name identity). Exported under the original names so callers are
   unchanged. */
const mountingRepo = makeStoneKindRepo<MountingRecord>({
  kind: "mounting",
  label: "mountings",
  toRow: (m) => ({
    ...m,
    kind: "mounting",
    entity: "oj",
    status: "avl-ins",
    costBasis: typeof m.cost === "number" ? m.cost : null,
    costCurrency: "EUR",
    listedPrice: typeof m.sell === "number" ? m.sell : null,
    listedCurrency: "EUR",
  }),
  fromRows: (rows) =>
    rows
      .filter((s: { id?: unknown; style?: unknown }) =>
        typeof s.id === "string" && typeof s.style === "string"
      )
      /* `events` is required on MountingRecord and the detail pane filters it
         during render — but only id + style are validated above, so a mirrored
         row without it would blank the section. Default at the read. */
      .map((s: unknown) => {
        const rec = s as MountingRecord;
        return Array.isArray(rec.events) ? rec : { ...rec, events: [] };
      }),
});

export const mirrorMountingUpsert = mountingRepo.mirrorUpsert;
export const mirrorMountingDelete = mountingRepo.mirrorDelete;
export const fetchMountingsFromSupabase = mountingRepo.fetchAll;
export const subscribeToMountingChanges = mountingRepo.subscribe;

export function nextMountingId(extra: { id: string }[] = []): string {
  let max = 0;
  /* Scan seed AND the caller's live/created records — once localCreated
     persists across reload, scanning the seed alone would re-mint an existing
     id (MT-017 again) and the id-keyed merge would collapse a created row. */
  for (const m of [...mountingsData, ...extra]) {
    const match = /^MT-(\d+)$/.exec(m.id);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  }
  return "MT-" + String(max + 1).padStart(3, "0");
}

export function emptyMounting(): MountingRecord {
  const today = new Date().toISOString().slice(0, 10);
  return {
    id: "",
    type: "Solitaire Head",
    style: "",
    metal: "18W",
    fits: "",
    cost: 0,
    sell: 0,
    qty: 0,
    reorder: 0,
    dmdx: "Not Listed",
    supplier: "",
    weight: "",
    lastOrdered: today,
    events: [
      { date: today, type: "created", detail: "Added to inventory", actor: "BA" },
    ],
  };
}
