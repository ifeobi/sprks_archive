/* ═══ Jewels brand options — editable value-list ════════════════════
   The brand a piece is made / sold under, chosen on the New Production
   Card form (stored on the card as `org`). Ben edits this in
   Settings → Production → Brands.

   Brand = the name/hallmark ON the piece — distinct from who SELLS it
   (that's "Origin / sold by"). A name can be both an entity and a brand:
   OJ already is, so GD can be too (added 2026-06-11). "No brand /
   white-label" covers B2B clients who bring their own brand.

   Persistence mirrors jewels-metals.ts (seed + edits + soft-delete +
   created, localStorage overlay). useBrandOptions() re-renders on edit. */

import { useEffect, useState } from "react";

export type BrandOption = {
  code: string;   // stored on the card as `org`, e.g. "OJ", "GD", "NONE"
  label: string;  // "OJ — SampleJewelryCo", "No brand / white-label"
  /* Legal company the brand books at — used ONLY to group the brand list
     under a company header (SampleJewelryCo / SampleRetailCo). Never leaks into money:
     accounting resolves the entity from the code via entityForBrand(). Absent
     on white-label. Every OJ-family storefront rolls up to "oj"; SampleRetailCo to
     "gd". Kept in sync with ENTITY_META.acctEntity (tokens.ts). */
  entity?: "oj" | "gd";
};

/* ─── Seed — the storefronts that commission / source atelier work
   (expanded 2026-07-12 per Ben). Facet answers "which storefront is this
   production for / came from" — the hallmark brand for jewelry brands, the
   referring storefront for the diamond sites (RealGems / Antwerp Diamonds /
   Vheny push clients to the bench; recording them keeps the source trackable).
   Grouped by booking company. SampleRetailCo is one entry — no shop-vs-website split
   on the floor (Ben: "no need"). Codes + dot colors match BRAND_COLORS. ─── */
export const SEED_BRANDS: BrandOption[] = [
  { code: "OJ",   label: "OJ — SampleJewelryCo",       entity: "oj" },
  { code: "AA",   label: "AA — Antwerp Ateliers", entity: "oj" },
  { code: "AJ",   label: "AJ — Ajediam",          entity: "oj" },
  { code: "HD",   label: "HD — Hartenstein",      entity: "oj" },
  { code: "AU",   label: "AU — Auctions",         entity: "oj" },
  { code: "RG",   label: "RG — RealGems",         entity: "oj" },
  { code: "AD",   label: "AD — Antwerp Diamonds", entity: "oj" },
  { code: "VH",   label: "VH — Vheny",            entity: "oj" },
  { code: "GD",   label: "GD — SampleRetailCo",          entity: "gd" },
  { code: "NONE", label: "No brand / white-label" },
];

/* Company header labels for grouping the brand list. Order matters — the
   filter + picker render companies in this order, white-label last. */
export const BRAND_COMPANIES: { entity: "oj" | "gd"; label: string }[] = [
  { entity: "oj", label: "SampleJewelryCo" },
  { entity: "gd", label: "SampleRetailCo" },
];

/* ─── localStorage overlay ─── */

type Overlay = {
  edited: Record<string, BrandOption>;
  deleted: string[];
  created: BrandOption[];
};

const STORE_KEY = "sprks.jewels-brands.v1";
const EVENT = "sprks-jewels-brands-changed";

const EMPTY: Overlay = { edited: {}, deleted: [], created: [] };

function readOverlay(): Overlay {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<Overlay>;
    return {
      edited: parsed.edited ?? {},
      deleted: parsed.deleted ?? [],
      created: parsed.created ?? [],
    };
  } catch {
    return EMPTY;
  }
}

function writeOverlay(next: Overlay) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* private mode / quota — swallow */
  }
}

/** The effective brand list: seed (minus deleted, with edits applied) + created. */
export function getBrandOptions(): BrandOption[] {
  const o = readOverlay();
  const fromSeed = SEED_BRANDS
    .filter((b) => !o.deleted.includes(b.code))
    /* Overlay the edit ON TOP OF the seed (not instead of it) so seed fields
       added later — e.g. the `entity` grouping — survive an edit that was
       saved before that field existed; a wholesale replace would drop OJ/GD
       brands into "Other" for anyone who ever relabelled them. */
    .map((b) => (o.edited[b.code] ? { ...b, ...o.edited[b.code] } : b));
  /* A code created as a custom brand BEFORE it became a seed (HD/AU/RG/AD/VH
     were promoted to seeds 2026-07-12) would otherwise render twice — once
     from seed, once from `created` — colliding React keys. Seed wins. */
  const seedCodes = new Set(SEED_BRANDS.map((b) => b.code));
  const created = o.created.filter((b) => !seedCodes.has(b.code));
  return [...fromSeed, ...created];
}

/** Label for a stored brand code — falls back to the raw code. */
export function brandLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return getBrandOptions().find((b) => b.code === code)?.label ?? code;
}

function isSeedCode(code: string): boolean {
  return SEED_BRANDS.some((b) => b.code === code);
}

/** Add a brand. Returns false if the code already exists. */
export function addBrandOption(opt: BrandOption): boolean {
  if (getBrandOptions().some((b) => b.code === opt.code)) return false;
  const o = readOverlay();
  if (isSeedCode(opt.code)) {
    /* Re-adding a (deleted) seed code restores the seed with the form's
       fields as an edit — a parallel created entry would render the code
       twice (once from seed, once from created). */
    writeOverlay({
      ...o,
      deleted: o.deleted.filter((c) => c !== opt.code),
      edited: { ...o.edited, [opt.code]: opt },
    });
    return true;
  }
  writeOverlay({ ...o, created: [...o.created, opt], deleted: o.deleted.filter((c) => c !== opt.code) });
  return true;
}

/** Edit a brand (seed or created), keyed by current code. */
export function updateBrandOption(code: string, patch: Partial<BrandOption>): void {
  const o = readOverlay();
  if (isSeedCode(code)) {
    const base = o.edited[code] ?? SEED_BRANDS.find((b) => b.code === code)!;
    writeOverlay({ ...o, edited: { ...o.edited, [code]: { ...base, ...patch } } });
  } else {
    writeOverlay({ ...o, created: o.created.map((b) => (b.code === code ? { ...b, ...patch } : b)) });
  }
}

/** Remove a brand. Seed brands are soft-deleted; created ones are dropped. */
export function deleteBrandOption(code: string): void {
  const o = readOverlay();
  if (isSeedCode(code)) {
    writeOverlay({ ...o, deleted: [...new Set([...o.deleted, code])], edited: omit(o.edited, code) });
  } else {
    writeOverlay({ ...o, created: o.created.filter((b) => b.code !== code) });
  }
}

/** Restore the seeded defaults. */
export function resetBrandOptions(): void {
  writeOverlay(EMPTY);
}

function omit<T extends Record<string, unknown>>(obj: T, key: string): T {
  const next = { ...obj };
  delete next[key];
  return next;
}

/* ─── React hook ─── */

export function useBrandOptions(): BrandOption[] {
  const [list, setList] = useState<BrandOption[]>(SEED_BRANDS);
  useEffect(() => {
    const sync = () => setList(getBrandOptions());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return list;
}
