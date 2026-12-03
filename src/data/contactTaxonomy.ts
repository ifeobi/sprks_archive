/* ═══ Contact Taxonomy — TYPE list + structured Tag catalogue ═══
   Brief: src/docs/briefs/contacts-tags-structured-rebuild.md (2026-05-18).
   Supersedes the flat ~150-node tree from contacts-types-and-tags.md.

   1. ContactType — single-pick industry identity. 22 mains, some with
      subs. Lives on each contact as `type: { id, sub? }`. Drives the
      header chip and the Apple Contacts Department field. UNCHANGED.

   2. Structured Tag catalogue — a *disciplined* tree:
        Section → Key → (Variety →) Value
      Leaf ids are namespaced `sec.key.value` (e.g. `dia.color.white`,
      `dia.size.cnt_150_169`, `gem.sap.origin.kashmir`). This is the
      fuel for the matching engine — structure is what lets you ask
      "who buys 1.50–1.69 ROUND GIA".

      Two catalogues:
      - TRADE  (`SEED_TRADE_CATALOGUE`)  — Diamonds · Gems · Jewels ·
        Metals. Shared by the **Buys** and **Sells** lanes.
      - SERVICE (`SEED_SERVICE_CATALOGUE`) — what a partner *does*.
        The separate **Services** lane.

      Contact storage stays flat string arrays (matching = set
      intersection): `buyTagIds[]`, `sellTagIds[]`, `serviceTagIds[]`.

   ─── Persistence ─────────────────────────────────────────────────
   Seeds below are the baseline. Settings → Desk
   Contacts lets Ben add / rename / remove entries; edits land in
   localStorage and survive reload (same pattern as users.ts).

   Reads go through the hooks / non-hook getters — they merge seed +
   overrides. Direct iteration of the SEED arrays misses edits.
*/

import { useEffect, useState } from "react";

/* Pure data (seeds, presets, types) now live in a React-free module so SERVER code can
   import them without pulling these client hooks into a Server Component graph. Re-exported
   here so every existing importer of this module keeps working unchanged. */
import {
  SEED_CONTACT_TYPES,
  SEED_TRADE_CATALOGUE,
  SEED_SERVICE_CATALOGUE,
  SEED_PERSON_ROLES,
  TAG_PRESETS,
  upgradeTradeCatalogue,
  derivePersonRolePrimary,
  personRoleLabel,
} from "./contactTaxonomySeed";
import type { ContactTypeSub, ContactType, TagTreeNode, TagPreset, PersonRole } from "./contactTaxonomySeed";

export {
  SEED_CONTACT_TYPES,
  SEED_TRADE_CATALOGUE,
  SEED_SERVICE_CATALOGUE,
  SEED_PERSON_ROLES,
  TAG_PRESETS,
  upgradeTradeCatalogue,
  derivePersonRolePrimary,
  personRoleLabel,
};
export type { ContactTypeSub, ContactType, TagTreeNode, TagPreset, PersonRole };

/* ─── Legacy id migration ────────────────────────────────────────────
   Old flat-tree ids (`_wht-cent`, `_gem-sap-kashmir`, `_pro-cnc`) →
   new structured ids. One old id may map to several new ones (a
   "Centers" tag becomes a White color + a CNT size). Anything NOT in
   this map is preserved on the contact as a read-only "Legacy" chip —
   honest-UI: never silently drop a tag. */

export const LEGACY_TAG_MAP: Record<string, string[]> = {
  // Whites
  "_wht-sml": ["dia.color.white", "dia.size.sml_smalls"],
  "_wht-dos": ["dia.color.white", "dia.size.dos_50_59"],
  "_wht-cent": ["dia.color.white", "dia.size.cnt_100_119"],
  "_wht-large": ["dia.color.white", "dia.size.lrg_500_599"],
  "_wht-spec": ["dia.color.white", "dia.size.spc_1000_1199"],
  "_wht-shape": ["dia.color.white", "dia.shape.fancy"],
  "_wht-old": ["dia.color.white"],
  "_wht-rose": ["dia.color.white"],
  "_wht-custom": ["dia.color.white"],
  "_wht-layout": ["dia.color.white"],
  "_wht-line": ["dia.color.white"],
  "_wht-side": ["dia.color.white"],
  "_wht-bluff": ["dia.color.white", "dia.size.cnt_100_119"],
  "_wht-exc": ["dia.color.white", "dia.size.spc_1000_1199"],
  // Smalls
  "_sml-com": ["dia.size.sml_smalls"],
  "_sml-nice": ["dia.size.sml_smalls"],
  "_sml-ex": ["dia.size.sml_smalls"],
  "_sml-closeout": ["dia.size.sml_smalls"],
  // LAB
  "_lab-sml": ["dia.type.lgd", "dia.size.sml_smalls"],
  "_lab-dos": ["dia.type.lgd", "dia.size.dos_50_59"],
  "_lab-cert": ["dia.type.lgd", "dia.size.cnt_100_119"],
  "_lab-spec": ["dia.type.lgd", "dia.size.lrg_500_599"],
  "_lab-shape": ["dia.type.lgd", "dia.shape.fancy"],
  "_lab-rough": ["dia.type.lgd"],
  "_lab-custom": ["dia.type.lgd"],
  // Treated
  "_treat-hpht": ["svc.diamond.hpht"],
  "_treat-yehuda": ["svc.diamond.yehuda"],
  // Gems
  "_gem-turmalin": ["gem.variety.tourmaline"],
  "_gem-tur-paraiba": ["gem.variety.tourmaline", "gem.tourmaline.color.paraiba"],
  "_gem-ruby": ["gem.variety.ruby"],
  "_gem-rub-burma": ["gem.variety.ruby", "gem.ruby.origin.burma"],
  "_gem-saphier": ["gem.variety.sapphire"],
  "_gem-sap-kashmir": ["gem.variety.sapphire", "gem.sapphire.origin.kashmir"],
  "_gem-sap-burma": ["gem.variety.sapphire", "gem.sapphire.origin.burma"],
  "_gem-emerald": ["gem.variety.emerald"],
  "_gem-em-columbia": ["gem.variety.emerald", "gem.emerald.origin.colombia"],
  "_gem-em-panjshir": ["gem.variety.emerald", "gem.emerald.origin.afghanistan"],
  "_gem-em-brazil": ["gem.variety.emerald", "gem.emerald.origin.brazil"],
  // Jewelry
  "_jwl-originals": ["jwl.style.originals"],
  "_jwl-historic": ["jwl.style.historic"],
  "_jwl-tennis": ["jwl.type.tennis"],
  "_jwl-exclusive": ["jwl.style.exclusive"],
  "_jwl-copies": ["jwl.style.copies"],
  "_jwl-mount": ["jwl.type.ring"],
  "_jwl-chain": ["jwl.type.chain"],
  "_jwl-watch": ["jwl.category.watch"],
  // Watches
  "_watch-rolex": ["jwl.category.watch", "jwl.watch_brand.rolex"],
  "_watch-patek": ["jwl.category.watch", "jwl.watch_brand.patek"],
  "_watch-ap": ["jwl.category.watch", "jwl.watch_brand.ap"],
  "_watch-maker": ["jwl.category.watch", "jwl.watch_brand.other"],
  // Metals
  "_pm-dore": ["met.metal.gold", "met.form.dore"],
  "_pm-bullion": ["met.metal.gold", "met.form.bullion"],
  "_pm-coins": ["met.metal.gold", "met.form.coins"],
  "_pm-refining": ["met.form.refined"],
  "_pms-silver": ["met.metal.silver"],
  // Production / Diamond service → Services lane
  "_pro-atelier": ["svc.prod.atelier"],
  "_pro-cast": ["svc.prod.cast"],
  "_pro-print": ["svc.prod.print_3d"],
  "_pro-3d": ["svc.prod.print_3d"],
  "_pro-gldsm": ["svc.prod.goldsmith"],
  "_pro-hand": ["svc.prod.goldsmith_hand"],
  "_pro-clean": ["svc.prod.clean"],
  "_pro-laser": ["svc.prod.laser"],
  "_pro-poro": ["svc.prod.poro"],
  "_pro-cnc": ["svc.prod.cnc"],
  "_setting-smalls": ["svc.setting.smalls"],
  "_setting-watch": ["svc.setting.watch"],
  "_setting-specials": ["svc.setting.large"],
  "_setting-gems": ["svc.setting.gems"],
  "_dsv-planer": ["svc.diamond.planning"],
  "_dsv-scan": ["svc.diamond.scan"],
  "_dsv-freeline": ["svc.diamond.freeline"],
  "_dsv-yehuda": ["svc.diamond.yehuda"],
  "_dsv-hpht": ["svc.diamond.hpht"],
  "_dsv-boil": ["svc.diamond.boil"],
  "_dsv-cut": ["svc.diamond.laser_cut"],
  "_dsv-brute": ["svc.diamond.brute"],
  "_dsv-drill": ["svc.diamond.laser_drill"],
  "_dsv-sort": ["svc.diamond.sort"],
  "_dsv-grade": ["svc.diamond.grade"],
  "_svc-shipping": ["svc.misc.shipping"],
  "_svc-driver": ["svc.misc.driver"],
  "_svc-financing": ["svc.misc.financing"],
  "_svc-equipment": ["svc.misc.equipment"],
  // 2026-05-27 catalogue cleanup — collapsed Lab FR/DR splits to clean
  // GIA/HRD/IGI; dropped the bogus Form (Faceted-only) dimension,
  // dropped Lab None/Other (nobody says "I prefer ungraded"). Migrate
  // any contact carrying the old ids onto the new clean ids.
  "dia.form.faceted": [],
  /* dia.lab.none was dropped here 2026-05-27 — REINTRODUCED as a real
     pickable leaf 2026-07-16 (tag-editor rework: "buys uncertified";
     cert-less stones stamp it). It must NOT be in this map anymore or
     migrateTagIds silently erases every new "None" pick. */
  "dia.lab.other": [],
  "dia.lab.gia_fr": ["dia.lab.gia"],
  "dia.lab.gia_dr": ["dia.lab.gia"],
  "dia.lab.hrd_fr": ["dia.lab.hrd"],
  "dia.lab.hrd_dr": ["dia.lab.hrd"],
  "dia.lab.igi_fr": ["dia.lab.igi"],
  "dia.lab.igi_dr": ["dia.lab.igi"],
};

/** Old ids that belong to the Services lane (used when migrating a
 *  contact's buy/sell arrays — service-y legacy tags move lanes). */
const LEGACY_SERVICE_PREFIXES = ["_pro-", "_setting-", "_dsv-", "_svc-", "_treat-"];

export type MigratedTags = {
  /** New structured ids for the trade lanes. */
  trade: string[];
  /** New structured ids that belong to the Services lane. */
  service: string[];
  /** Original ids with no mapping — keep as read-only legacy chips. */
  legacy: string[];
};

/** Split + migrate a legacy flat id array. New structured ids pass
 *  through untouched (idempotent). */
export function migrateTagIds(ids: string[]): MigratedTags {
  const trade = new Set<string>();
  const service = new Set<string>();
  const legacy: string[] = [];
  for (const id of ids) {
    if (!id) continue;
    // Check LEGACY_TAG_MAP first — it now covers both flat underscore
    // ids (_wht-cent) AND deprecated structured ids (dia.lab.gia_fr →
    // dia.lab.gia per 2026-05-27 catalogue cleanup; empty array means
    // drop). A retired id that's no longer in the map AND not present
    // in the catalogue surfaces as a read-only "Legacy" chip.
    if (Object.prototype.hasOwnProperty.call(LEGACY_TAG_MAP, id)) {
      const mapped = LEGACY_TAG_MAP[id];
      for (const m of mapped) {
        (m.startsWith("svc.") ? service : trade).add(m);
      }
      continue;
    }
    if (id.startsWith("_")) {
      legacy.push(id);
      continue;
    }
    // Already a new structured id with no migration.
    (id.startsWith("svc.") ? service : trade).add(id);
  }
  return { trade: [...trade], service: [...service], legacy };
}

/** True if an old id semantically belonged to the Services lane. */
export function isLegacyServiceId(id: string): boolean {
  return LEGACY_SERVICE_PREFIXES.some((p) => id.startsWith(p));
}

/** True if this id is in the deprecation map (flat-underscore legacy
 *  OR newer structured ids retired by a later catalogue cleanup). Used
 *  by the auto-migrate effect to decide whether to run. */
export function isDeprecatedTagId(id: string): boolean {
  if (!id) return false;
  if (id.startsWith("_")) return true;
  return Object.prototype.hasOwnProperty.call(LEGACY_TAG_MAP, id);
}

/* ─── Persistence layer (localStorage) ───────────────────────────── */

const STORE_KEY = "sprks.contact-taxonomy.v2";
const EVENT = "sprks-contact-taxonomy-changed";

type Store = {
  types?: ContactType[];
  trade?: TagTreeNode[];
  service?: TagTreeNode[];
  roles?: PersonRole[];
};

function readStore(): Store {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(next: Store) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* swallow */
  }
}

/* ─── Non-hook readers ───────────────────────────────────────────── */

export function getContactTypes(): ContactType[] {
  return readStore().types ?? SEED_CONTACT_TYPES;
}

export function getTradeCatalogue(): TagTreeNode[] {
  return readStore().trade ?? SEED_TRADE_CATALOGUE;
}

export function getServiceCatalogue(): TagTreeNode[] {
  return readStore().service ?? SEED_SERVICE_CATALOGUE;
}

/** The person-role catalogue (what an individual does at their company). */
export function getPersonRoles(): PersonRole[] {
  return readStore().roles ?? SEED_PERSON_ROLES;
}

/** Trade + Service merged — for id→label resolution across any lane. */
export function getAllCatalogues(): TagTreeNode[] {
  return [...getTradeCatalogue(), ...getServiceCatalogue()];
}

/* Back-compat alias: legacy callers said `getTagTree()` meaning the
   selectable catalogue. Trade is the default surface. */
export const getTagTree = getTradeCatalogue;

/* ─── Hook readers (subscribe to localStorage changes) ───────────── */

function useTaxonomySlice<T>(read: () => T): T {
  const [val, setVal] = useState<T>(() => read());
  useEffect(() => {
    const handler = () => setVal(read());
    window.addEventListener(EVENT, handler);
    window.addEventListener("storage", handler);
    return () => {
      window.removeEventListener(EVENT, handler);
      window.removeEventListener("storage", handler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return val;
}

export function useContactTypes(): ContactType[] {
  return useTaxonomySlice(getContactTypes);
}

export function useTradeCatalogue(): TagTreeNode[] {
  return useTaxonomySlice(getTradeCatalogue);
}

export function useServiceCatalogue(): TagTreeNode[] {
  return useTaxonomySlice(getServiceCatalogue);
}

export function usePersonRoles(): PersonRole[] {
  return useTaxonomySlice(getPersonRoles);
}

/* Back-compat alias. */
export const useTagTree = useTradeCatalogue;

export function getTagPresets(): TagPreset[] {
  return TAG_PRESETS;
}

/* ─── Mutators ───────────────────────────────────────────────────── */

export function setContactTypes(types: ContactType[]) {
  writeStore({ ...readStore(), types });
  void saveCatalogueRemote("types", types);
}

export function setTradeCatalogue(trade: TagTreeNode[]) {
  writeStore({ ...readStore(), trade });
  void saveCatalogueRemote("trade", trade);
}

export function setServiceCatalogue(service: TagTreeNode[]) {
  writeStore({ ...readStore(), service });
  void saveCatalogueRemote("service", service);
}

export function setPersonRoles(roles: PersonRole[]) {
  writeStore({ ...readStore(), roles });
  void saveCatalogueRemote("roles", roles);
}

/* Back-compat alias. */
export const setTagTree = setTradeCatalogue;

export function resetTaxonomyToSeed() {
  writeStore({});
  void clearCatalogueRemote();
}

/* ─── Shared-catalogue bridge (server = source of truth) ─────────────
   localStorage above stays a fast SYNC cache so every getter/hook stays
   synchronous and SSR-safe. The server row is the source of truth: mutators
   mirror to it, and hydrateCatalogueFromServer() pulls it into the cache on
   client load (seed fallback per kind). Dynamic import keeps the browser-only
   supabase repo out of any server bundle that imports a getter. */

let _hydrated = false;

async function saveCatalogueRemote(
  kind: "trade" | "service" | "types" | "roles",
  tree: TagTreeNode[] | ContactType[] | PersonRole[],
): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const { saveCatalogue } = await import("@/lib/supabase/contactCatalogueRepo");
    await saveCatalogue(kind, tree);
  } catch {
    /* fail-soft: local cache already updated */
  }
}

async function clearCatalogueRemote(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const { clearCatalogueServer } = await import("@/lib/supabase/contactCatalogueRepo");
    await clearCatalogueServer();
  } catch {
    /* fail-soft */
  }
}

/** Pull the shared catalogue from the server into the local cache once per
    load. Absent kinds keep their seed. Fail-soft. Call from a top-level
    client mount. */
export async function hydrateCatalogueFromServer(): Promise<void> {
  if (typeof window === "undefined" || _hydrated) return;
  _hydrated = true;
  try {
    const { fetchCatalogue } = await import("@/lib/supabase/contactCatalogueRepo");
    const remote = await fetchCatalogue();
    if (remote && Object.keys(remote).length > 0) {
      writeStore({ ...readStore(), ...remote });
    }
  } catch {
    /* fail-soft: seed/local cache stands */
  }
}

/* ─── Tag metadata (ContactTagRef) ──────────────────────────────────
   Per `briefs/contacts-engine-and-portal.md`: each tag on a contact
   carries provenance that drives the AI engine + review queue.

   Legacy `buyTagIds` / `sellTagIds` / `serviceTagIds` arrays stay the
   canonical id lists. `resolveTagRef(contactId, lane, tagId)` returns
   a `ContactTagRef` from a seed-side metadata map, defaulting to
   `manual`. Real metadata persistence ships in the engine phase. */

export type ContactTagSource = "manual" | "from-chat" | "from-deals" | "inferred";
export type ContactTagState = "active" | "pending" | "dormant" | "negative";
export type TagLane = "buys" | "sells" | "services" | "negative";

export type ContactTagRef = {
  id: string;
  source: ContactTagSource;
  confidence: number;
  lastReinforcedAt: string;
  state: ContactTagState;
  proposedAt?: string;
  dismissedAt?: string;
};

export function tagRefFromId(
  id: string,
  opts: Partial<ContactTagRef> = {},
): ContactTagRef {
  return {
    id,
    source: opts.source ?? "manual",
    confidence: opts.confidence ?? 1,
    lastReinforcedAt: opts.lastReinforcedAt ?? "2026-01-01",
    state: opts.state ?? "active",
    proposedAt: opts.proposedAt,
    dismissedAt: opts.dismissedAt,
  };
}

/* Per-(contactId, lane, tagId) metadata seed — keyed on the NEW
   structured ids so demo contacts still show varied source colours.
   The full engine generates these on the fly from deal + chat
   history. */
type SeedKey = `${number}:${TagLane}:${string}`;

const SEED_TAG_METADATA: Partial<Record<SeedKey, Partial<ContactTagRef>>> = {
  // Oleg Petrov (1) — long-running buyer
  "1:buys:dia.size.cnt_100_119": { source: "from-deals", confidence: 8, lastReinforcedAt: "2026-05-10" },
  "1:buys:dia.shape.fancy": { source: "from-deals", confidence: 5, lastReinforcedAt: "2026-04-22" },
  "1:sells:dia.size.sml_smalls": { source: "manual", confidence: 1, lastReinforcedAt: "2025-11-12" },

  // Tatiana Volkov (2) — repeat client
  "2:buys:dia.shape.fancy": { source: "from-deals", confidence: 4, lastReinforcedAt: "2026-05-04" },
  "2:buys:dia.size.cnt_100_119": { source: "from-deals", confidence: 6, lastReinforcedAt: "2026-05-01" },

  // Surat Gems (5) — supplier
  "5:sells:dia.size.sml_smalls": { source: "from-deals", confidence: 5, lastReinforcedAt: "2026-04-18" },
  "5:sells:dia.size.cnt_100_119": { source: "from-deals", confidence: 2, lastReinforcedAt: "2026-03-22" },

  // Beate Kalisch (7) — designer-jeweler
  "7:buys:jwl.style.originals": { source: "from-chat", confidence: 3, lastReinforcedAt: "2026-04-11" },
  "7:buys:jwl.type.ring": { source: "from-deals", confidence: 4, lastReinforcedAt: "2026-04-29" },

  // Shalom Hoek (8) — partnership
  "8:buys:dia.size.cnt_100_119": { source: "from-deals", confidence: 5, lastReinforcedAt: "2026-05-12" },
  "8:buys:dia.shape.fancy": { source: "from-deals", confidence: 3, lastReinforcedAt: "2026-04-30" },
  "8:buys:dia.size.spc_1000_1199": { source: "manual", confidence: 1, lastReinforcedAt: "2026-02-14" },
  "8:sells:dia.size.cnt_100_119": { source: "from-deals", confidence: 2, lastReinforcedAt: "2026-03-19" },

  // Patel & Sons (9) — fancy color supplier
  "9:sells:dia.shape.fancy": { source: "from-deals", confidence: 4, lastReinforcedAt: "2026-04-04" },
  "9:sells:gem.emerald.origin.colombia": { source: "from-deals", confidence: 2, lastReinforcedAt: "2026-02-22" },

  // De Haan Diamonds (11) — premium wholesaler
  "11:sells:dia.size.cnt_100_119": { source: "from-deals", confidence: 4, lastReinforcedAt: "2026-05-08" },
  "11:sells:dia.shape.fancy": { source: "from-deals", confidence: 3, lastReinforcedAt: "2026-04-15" },
  "11:sells:dia.size.lrg_500_599": { source: "from-deals", confidence: 2, lastReinforcedAt: "2026-03-28" },

  // Hartenstein GmbH (13) — lab-grown partner
  "13:buys:dia.type.lgd": { source: "from-chat", confidence: 2, lastReinforcedAt: "2026-04-12" },
  "13:buys:dia.size.sml_smalls": { source: "inferred", confidence: 1, lastReinforcedAt: "2026-03-08" },

  // Venus Jewel — Kavin (40), rounds desk
  "40:sells:dia.size.cnt_100_119": { source: "from-deals", confidence: 7, lastReinforcedAt: "2026-05-13" },
  "40:sells:dia.size.dos_50_59": { source: "from-deals", confidence: 4, lastReinforcedAt: "2026-04-21" },
  "40:sells:dia.shape.round": { source: "from-deals", confidence: 3, lastReinforcedAt: "2026-04-03" },

  // Venus Jewel — Dharmesh (41), fancy shapes desk
  "41:sells:dia.shape.fancy": { source: "from-deals", confidence: 5, lastReinforcedAt: "2026-05-09" },
  "41:sells:dia.size.cnt_100_119": { source: "from-deals", confidence: 2, lastReinforcedAt: "2026-04-02" },
};

export function resolveTagRef(
  contactId: number,
  lane: TagLane,
  tagId: string,
): ContactTagRef {
  const key: SeedKey = `${contactId}:${lane}:${tagId}`;
  return tagRefFromId(tagId, SEED_TAG_METADATA[key]);
}

/* ─── Lookup helpers ─────────────────────────────────────────────── */

export function resolveContactType(
  ref: { id: string; sub?: string } | undefined | null,
  types: ContactType[] = getContactTypes(),
): { label: string; subLabel?: string; display: string } | null {
  if (!ref?.id) return null;
  const t = types.find((x) => x.id === ref.id);
  if (!t) return null;
  if (!ref.sub) return { label: t.label, display: t.label };
  const sub = t.subs?.find((x) => x.id === ref.sub);
  if (!sub) return { label: t.label, display: t.label };
  return { label: t.label, subLabel: sub.label, display: `${t.label} · ${sub.label}` };
}

function flattenTree(
  tree: TagTreeNode[],
  acc: Map<string, TagTreeNode> = new Map(),
): Map<string, TagTreeNode> {
  for (const node of tree) {
    acc.set(node.id, node);
    if (node.children?.length) flattenTree(node.children, acc);
  }
  return acc;
}

let flatCache: { tree: TagTreeNode[]; flat: Map<string, TagTreeNode> } | null = null;

/** id → node. Looks across trade + service catalogues so any chip
 *  resolves regardless of lane. */
export function getTagById(
  id: string,
  tree: TagTreeNode[] = getAllCatalogues(),
): TagTreeNode | null {
  if (!flatCache || flatCache.tree !== tree) {
    flatCache = { tree, flat: flattenTree(tree) };
  }
  return flatCache.flat.get(id) ?? null;
}

/** id → full label path, e.g. ["Diamonds","Color","White"]. Searches
 *  trade then service. Returns null if unknown (e.g. unmapped legacy). */
export function getTagPath(
  id: string,
  tree: TagTreeNode[] = getAllCatalogues(),
): string[] | null {
  function walk(nodes: TagTreeNode[], acc: string[]): string[] | null {
    for (const node of nodes) {
      const here = [...acc, node.label];
      if (node.id === id) return here;
      if (node.children?.length) {
        const found = walk(node.children, here);
        if (found) return found;
      }
    }
    return null;
  }
  return walk(tree, []);
}

/** Short label for a tag id (last path segment), with the parent key
 *  as context, e.g. "Color · White". Falls back to the raw id. */
export function tagShortLabel(id: string): string {
  const path = getTagPath(id);
  if (!path || path.length === 0) return id;
  if (path.length === 1) return path[0];
  return `${path[path.length - 2]} · ${path[path.length - 1]}`;
}

/** Top-level section/group for an id ("dia" → Diamonds bucket). */
export function getTagBucket(
  id: string,
  tree: TagTreeNode[] = getAllCatalogues(),
): TagTreeNode | null {
  return tree.find((b) => b.id === id) ?? null;
}
