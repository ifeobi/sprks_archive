/* ═══ Entity Configuration — hierarchy of companies, brands, and modules ═══

   SPRKS operates through multiple legal entities and brands:
   - Legal Companies: VAT-registered businesses with separate accounting (BR, OJ, GD)
   - Brands/Projects: Marketing labels under a parent company (AA, AJ under OJ)

   Each legal company has module assignments that determine what sidebar
   sections and features are available. Brands inherit their parent's
   modules but can have their own storefront, branding, and engraving.

   Phase A: local state, session-only mutations
   Phase B: persisted via API from BusinessProject table */

/* ─── Types ─── */

export type EntityType = "company" | "brand";

export type EntityModule = "carats" | "jewels" | "retail" | "ecommerce";

/* ─── Stock capability tokens ───
   Diamond-trading features a company's loose-stone stock screens expose.
   A company without a token hides that feature (lean mode). */
export type StockCapability =
  | "rapnet"        // RapNet listing switch + tab
  | "dmdx"          // DMDX/VRT virtual-stock actions
  | "rapPricing"    // Rap-discount columns + parcel price ladder / %
  | "memo"          // memo / consignment math surfaces
  | "sieve"         // parcel sieve / boil / layout snapshot panel
  | "hartenstein";  // Hartenstein.diamonds publishing fields

/* The full diamond-trading desk capability set (SampleTradingCo). Single source
   of truth — the seed below, hasStockCap, and the stock screens all derive
   from this so the list can never drift across copies. */
export const STOCK_CAPS_FULL: readonly StockCapability[] = [
  "rapnet", "dmdx", "rapPricing", "memo", "sieve", "hartenstein",
];

/* Resolve a company's stock capability set from a known entity list (so a
   React component can pass its hydration-safe useAllEntities() snapshot, and
   non-React callers can pass getAllEntities()). A missing/empty config is lean
   (no caps) EXCEPT unknown "br" which falls back to the full set so existing
   BR call sites stay fully featured even before the registry loads. */
export function stockCapsFor(
  entityId: string,
  entities: EntityConfig[],
): Set<StockCapability> {
  const cfg = entities.find((e) => e.id === entityId);
  const list = cfg?.stockCapabilities ?? (entityId === "br" ? STOCK_CAPS_FULL : []);
  return new Set(list);
}

export type BankAccount = {
  id: string;
  bankName: string;
  iban: string;
  bic?: string;
  currency: "EUR" | "USD" | "GBP" | "AED";
  label: string;
};

export type EntityConfig = {
  id: string;
  type: EntityType;
  code: string;
  name: string;
  color: string;
  parentId?: string;
  role: string;

  /* Legal company fields */
  vatNumber?: string;
  registrationNumber?: string;
  registrationType?: string;
  address?: string;
  jurisdiction?: string;
  vatRate?: number;
  modules: EntityModule[];
  primaryCurrency?: string;
  bankAccounts: BankAccount[];

  /* ─── Stock capabilities ───
     Which diamond-trading features a company's loose-stone stock screens
     expose. A full diamond trader (SampleTradingCo) has the whole set; a lean
     jewelry house (SampleJewelryCo) leaves this empty/undefined so its stock
     screens hide Rap pricing, DMDX/Rapnet sync, memo math, sieve/boil and
     Hartenstein publishing — columns AND actions AND their write paths.
     Absent/empty === fully lean. */
  stockCapabilities?: StockCapability[];

  /* Brand fields */
  storefrontUrl?: string;
  engraving?: string;

  /* Metadata */
  isArchived: boolean;
  createdAt: string;
};

/* ─── Module definitions ─── */

export const MODULE_DEFS: Record<EntityModule, { label: string; desc: string; icon: string }> = {
  carats: { label: "Carats", desc: "Diamond trading — singles, parcels, diamond documents", icon: "diamond" },
  jewels: { label: "Jewels", desc: "Production, inventory, collections, mountings, findings", icon: "jewels" },
  retail: { label: "Retail", desc: "POS, location-filtered stock, walk-in sales", icon: "shop" },
  ecommerce: { label: "E-commerce", desc: "Storefronts, DMDX push, online orders, auctions", icon: "globe" },
};

/* ─── Color palette for entities ─── */

export const ENTITY_COLOR_PALETTE = [
  { label: "Emerald", hex: "#10b981" },
  { label: "Blue", hex: "#3b82f6" },
  { label: "Orange", hex: "#f97316" },
  { label: "Purple", hex: "#8b5cf6" },
  { label: "Pink", hex: "#ec4899" },
  { label: "Teal", hex: "#14b8a6" },
  { label: "Red", hex: "#ef4444" },
  { label: "Amber", hex: "#f59e0b" },
  { label: "Indigo", hex: "#6366f1" },
  { label: "Lime", hex: "#84cc16" },
];

/* ─── Default entity data ─── */

export const defaultEntities: EntityConfig[] = [
  {
    id: "br",
    type: "company",
    code: "BR",
    name: "SampleTradingCo BV",
    color: "#10b981",
    role: "Diamond trading — loose stones, parcels",
    /* Real numbers entered via Settings → Entities → Edit. Seed
       ships blank rather than fabricated placeholders so the registry
       never displays a fake legal id as if it were real. */
    vatNumber: "",
    registrationNumber: "",
    registrationType: "KBO",
    address: "Hoveniersstraat 19, 2018 Antwerpen, Belgium",
    jurisdiction: "Belgium (21% BTW)",
    vatRate: 0.21,
    modules: ["carats", "ecommerce"],
    primaryCurrency: "USD",
    /* Full diamond-trading desk — every stock feature on. */
    stockCapabilities: [...STOCK_CAPS_FULL],
    bankAccounts: [
      { id: "ba-br-1", bankName: "KBC Pro", iban: "BE68 7350 xxxx xxxx", currency: "EUR", label: "Primary EUR" },
      { id: "ba-br-2", bankName: "JPMorgan Chase", iban: "US12 xxxx xxxx xxxx", currency: "USD", label: "USD Account" },
    ],
    isArchived: false,
    createdAt: "2020-01-15",
  },
  {
    id: "oj",
    type: "company",
    code: "OJ",
    name: "SampleJewelryCo BV",
    color: "#3b82f6",
    role: "Jewelry production, e-commerce, auctions",
    vatNumber: "",
    registrationNumber: "",
    registrationType: "KBO",
    address: "Schupstraat 9, 2018 Antwerpen, Belgium",
    jurisdiction: "Belgium (21% BTW)",
    vatRate: 0.21,
    modules: ["jewels", "ecommerce"],
    primaryCurrency: "EUR",
    /* Lean by design — no stockCapabilities. A jewelry house trades loose
       stones to mount, not on the Rap market, so the diamond-trading
       surfaces (Rap pricing, DMDX/Rapnet, memo math, sieve/boil,
       Hartenstein) stay hidden on OJ stock screens. */
    bankAccounts: [
      { id: "ba-oj-1", bankName: "ING Belgium", iban: "BE42 3100 xxxx xxxx", currency: "EUR", label: "Primary EUR" },
    ],
    isArchived: false,
    createdAt: "2021-06-01",
  },
  {
    id: "aa",
    type: "brand",
    code: "AA",
    name: "Antwerp Ateliers",
    color: "#8b5cf6",
    parentId: "oj",
    role: "Production facility — casting, bench, QC",
    modules: [],
    bankAccounts: [],
    storefrontUrl: "antwerpateliers.com",
    engraving: "AA",
    isArchived: false,
    createdAt: "2021-06-01",
  },
  {
    id: "aj",
    type: "brand",
    code: "AJ",
    name: "Ajediam",
    color: "#ec4899",
    parentId: "oj",
    role: "Retail brand — showroom + online",
    modules: [],
    bankAccounts: [],
    storefrontUrl: "ajediam.com",
    engraving: "Ajediam",
    isArchived: false,
    createdAt: "2022-03-15",
  },
  {
    id: "gd",
    type: "company",
    code: "GD",
    name: "SampleRetailCo",
    color: "#f97316",
    role: "Paris retail boutique — consignment sales",
    vatNumber: "",
    registrationNumber: "",
    registrationType: "SIREN",
    address: "31-33 Rue de Mogador, 75009 Paris, France",
    jurisdiction: "France (20% TVA)",
    vatRate: 0.20,
    modules: ["retail", "ecommerce"],
    primaryCurrency: "EUR",
    bankAccounts: [
      { id: "ba-gd-1", bankName: "CIC — Agence Paris Mogador", iban: "", currency: "EUR", label: "Primary EUR" },
    ],
    isArchived: false,
    createdAt: "2023-09-01",
  },
];

/* ─── Helpers ─── */

export function getCompanies(entities: EntityConfig[]): EntityConfig[] {
  return entities.filter((e) => e.type === "company" && !e.isArchived);
}

export function getBrandsForCompany(entities: EntityConfig[], companyId: string): EntityConfig[] {
  return entities.filter((e) => e.type === "brand" && e.parentId === companyId && !e.isArchived);
}

export function getParentCompany(entities: EntityConfig[], brandId: string): EntityConfig | undefined {
  const brand = entities.find((e) => e.id === brandId);
  if (!brand?.parentId) return undefined;
  return entities.find((e) => e.id === brand.parentId);
}

/** True when the given company exposes a stock capability on its loose-stone
 *  screens. Reads the live entity registry (override-aware), so a capability
 *  toggled in Settings takes effect without a reload. A missing entity, a
 *  brand (which has no own books), or an empty/absent stockCapabilities all
 *  return false === lean. Unknown ids fall back to BR's full set ONLY for
 *  "br" so the thousands of existing BR call sites stay fully featured. */
export function hasStockCap(entityId: string, cap: StockCapability): boolean {
  return stockCapsFor(entityId, getAllEntities()).has(cap);
}

/* ─── Entity CRUD (localStorage) ─────────────────────────────────────
   Mirrors the override pattern from src/data/users.ts, personas.ts,
   stations.ts, roles.ts. Edits to seed entities → diff override patch.
   New entities → stored whole in `created`. Deletes → soft for seeds,
   hard for created. useAllEntities re-renders on any mutation. */

import { useEffect, useState } from "react";
import { addAuditEntry } from "@/data/audit-log";
import { getCurrentActorInfo } from "@/data/users";
import { registerUndoApplier } from "@/ui/chrome/undoPersistence";

type EntityOverride = Partial<Omit<EntityConfig, "id">>;
type EntityStore = {
  overrides: Record<string, EntityOverride>;
  created: EntityConfig[];
  deleted: string[];
};

const ENTITY_STORE_KEY = "sprks-entity-overrides";
const ENTITY_EVENT = "sprks-entities-changed";
const EMPTY_ENTITY_STORE: EntityStore = {
  overrides: {},
  created: [],
  deleted: [],
};

function readEntityStore(): EntityStore {
  if (typeof window === "undefined") return EMPTY_ENTITY_STORE;
  try {
    const raw = window.localStorage.getItem(ENTITY_STORE_KEY);
    if (!raw) return EMPTY_ENTITY_STORE;
    const parsed = JSON.parse(raw);
    return {
      overrides: parsed.overrides ?? {},
      created: Array.isArray(parsed.created) ? parsed.created : [],
      deleted: Array.isArray(parsed.deleted) ? parsed.deleted : [],
    };
  } catch {
    return EMPTY_ENTITY_STORE;
  }
}

function writeEntityStore(next: EntityStore) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ENTITY_STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(ENTITY_EVENT));
  } catch {
    /* swallow quota / private mode failures */
  }
}

function applyEntityOverrides(e: EntityConfig): EntityConfig {
  const o = readEntityStore().overrides[e.id];
  if (!o) return e;
  return { ...e, ...o };
}

export function getAllEntities(): EntityConfig[] {
  const s = readEntityStore();
  const seeds = defaultEntities
    .filter((x) => !s.deleted.includes(x.id))
    .map(applyEntityOverrides);
  const created = s.created.filter((x) => !s.deleted.includes(x.id));
  return [...seeds, ...created];
}

function entityTarget(id: string): string {
  const all = getAllEntities();
  const e = all.find((x) => x.id === id);
  return e ? `${e.name} (${id})` : id;
}

export function patchEntity(id: string, patch: EntityOverride) {
  const s = readEntityStore();
  const target = entityTarget(id);
  const createdIdx = s.created.findIndex((x) => x.id === id);
  if (createdIdx >= 0) {
    s.created[createdIdx] = { ...s.created[createdIdx], ...patch } as EntityConfig;
    writeEntityStore(s);
    addAuditEntry({
      action: "Edited entity",
      target,
      category: "entities",
      ...getCurrentActorInfo(),
    });
    return;
  }
  if (Object.keys(patch).length === 0) {
    delete s.overrides[id];
  } else {
    s.overrides[id] = { ...(s.overrides[id] ?? {}), ...patch };
  }
  writeEntityStore(s);
  addAuditEntry({
    action: "Edited entity",
    target,
    category: "entities",
    ...getCurrentActorInfo(),
  });
}

export function createEntity(e: EntityConfig) {
  const store = readEntityStore();
  const exists =
    defaultEntities.some((x) => x.id === e.id) ||
    store.created.some((x) => x.id === e.id);
  if (exists) throw new Error(`Entity id already exists: ${e.id}`);
  store.created.push(e);
  store.deleted = store.deleted.filter((id) => id !== e.id);
  writeEntityStore(store);
  addAuditEntry({
    action: "Added entity",
    target: `${e.name} (${e.id})`,
    category: "entities",
    ...getCurrentActorInfo(),
  });
}

export function deleteEntity(id: string) {
  const s = readEntityStore();
  const target = entityTarget(id);
  const createdIdx = s.created.findIndex((x) => x.id === id);
  if (createdIdx >= 0) {
    s.created.splice(createdIdx, 1);
    delete s.overrides[id];
  } else {
    if (!s.deleted.includes(id)) s.deleted.push(id);
    delete s.overrides[id];
  }
  writeEntityStore(s);
  addAuditEntry({
    action: "Removed entity",
    target,
    category: "entities",
    ...getCurrentActorInfo(),
  });
}

/* Exact inverse of deleteEntity — the Undo take-back for a removed entity.
   A SEED entity was tombstoned in `deleted`, so restore = un-tombstone (NOT
   createEntity, which throws "id already exists" because the seed id never
   left defaultEntities). A user-created entity was spliced out of `created`,
   so restore = re-add it. Both paths also clear any stale tombstone. */
export function restoreEntity(e: EntityConfig) {
  const s = readEntityStore();
  s.deleted = s.deleted.filter((id) => id !== e.id);
  const isSeed = defaultEntities.some((x) => x.id === e.id);
  if (!isSeed && !s.created.some((x) => x.id === e.id)) {
    s.created.push(e);
  }
  writeEntityStore(s);
  addAuditEntry({
    action: "Restored entity",
    target: `${e.name} (${e.id})`,
    category: "entities",
    ...getCurrentActorInfo(),
  });
}

/* Cross-reload applier — after a page refresh, an undone entity delete replays
   here from its persisted { kind: "restore-entity", payload: entity }. Runs at
   module load so it's registered before the undo journal rehydrates. */
registerUndoApplier("restore-entity", (payload) => {
  restoreEntity(payload as EntityConfig);
});

export function useAllEntities(): EntityConfig[] {
  const [list, setList] = useState<EntityConfig[]>(defaultEntities);
  useEffect(() => {
    const sync = () => setList(getAllEntities());
    sync();
    window.addEventListener(ENTITY_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(ENTITY_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return list;
}

export function emptyEntity(): EntityConfig {
  return {
    id: "",
    type: "company",
    code: "",
    name: "",
    color: ENTITY_COLOR_PALETTE[0].hex,
    role: "",
    vatNumber: "",
    registrationNumber: "",
    address: "",
    jurisdiction: "",
    vatRate: 21,
    modules: [],
    primaryCurrency: "EUR",
    bankAccounts: [],
    isArchived: false,
    createdAt: new Date().toISOString().slice(0, 10),
  };
}
