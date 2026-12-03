"use client";

/* ═══ Carats catalog overrides (persisted) ═══
   The carats settings tabs (BGM, Grades, Sizes) let an operator turn
   individual catalog values on/off. Those toggles used to be placebos
   (toast only, no state, lost on reload). This is the catalog.ts-style
   localStorage override layer that makes them real + durable.

   SCOPE — toggles ONLY. Shade + Milky are CLOSED RapNet enums (see
   src/lib/rapnet/csv-map.ts — they export straight to the RapNet upload),
   and the lab finish/fluorescence scales + sieve sizes are externally
   defined, so an operator may choose WHICH values they use but may not
   invent new ones (that would push invalid data into RapNet/cert flows).
   Adding brand-new values to genuinely-internal lists (Luster, Quality)
   is a separate editor — intentionally not here.

   Hydration: localStorage is read only AFTER mount via `useCaratsCatalogs()`
   so the first (server-matching) render uses the seed defaults and avoids a
   hydration mismatch (the SPRKS var-flip / persisted-store rule). */

import { useState, useEffect } from "react";
import { SHADE_OPTIONS, SIZE_CATEGORIES, SHAPES } from "./carats-settings";

const KEY = "sprks.carats-catalog-overrides.v1";
const EVENT = "sprks-carats-catalogs-changed";

/* Composite key "catalog:itemKey" → active. A code can repeat across
   catalogs (e.g. a grade code under several labs), so callers namespace
   it: `shade:WHITE`, `size:MIC`, `grade:GIA:cut:EX`, `range:0.30-0.49`. */
type Overrides = Record<string, boolean>;

function readOverrides(): Overrides {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Overrides) : {};
  } catch {
    return {};
  }
}

function writeOverrides(next: Overrides) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* quota / private mode — degrade silently, keep the UI alive */
  }
}

/** Effective active state for a catalog item: a persisted toggle wins
    over the seed default; absent override → the seed default. */
export function isCatalogActive(key: string, seedActive: boolean): boolean {
  const o = readOverrides();
  return key in o ? o[key] : seedActive;
}

/** Hydration-safe `isCatalogActive`: returns the seed default until the
    override store has mounted (`ready` from useCaratsCatalogs), then the
    override-aware value. Collapses the `ready ? isCatalogActive(key, seed) :
    seed` gate the Carats settings panels repeat once per row. */
export function catalogActiveHydrated(
  ready: boolean,
  key: string,
  seedActive: boolean,
): boolean {
  return ready ? isCatalogActive(key, seedActive) : seedActive;
}

/** Flip + persist one catalog item's active state. */
export function toggleCatalogActive(key: string, currentActive: boolean): void {
  const o = readOverrides();
  writeOverrides({ ...o, [key]: !currentActive });
}

/** Subscribe to catalog overrides. Returns `ready` (false on the server +
    first client render, true after mount) — gate `isCatalogActive` behind
    it so the first render matches the server (seed defaults) and there's no
    hydration mismatch. Re-renders on any toggle (its own tab or another). */
export function useCaratsCatalogs(): boolean {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    setVersion((v) => (v === 0 ? 1 : v)); // mark mounted
    const bump = () => setVersion((v) => v + 1);
    window.addEventListener(EVENT, bump);
    window.addEventListener("storage", bump);
    return () => {
      window.removeEventListener(EVENT, bump);
      window.removeEventListener("storage", bump);
    };
  }, []);
  return version > 0;
}

/* ─── Consumer getters ───
   Used at the point of use (Singles shade dropdown, Portal size chips) so a
   settings toggle actually hides/shows the value where it's picked. Read
   localStorage directly; callers gate behind `useCaratsCatalogs()` for
   hydration safety + re-render. */

/** Shade values still active for pickers (Singles). Closed RapNet enum —
    filtered, never extended. */
export function getActiveShadeOptions(): typeof SHADE_OPTIONS {
  return SHADE_OPTIONS.filter((s) => isCatalogActive(`shade:${s.code}`, s.isActive));
}

/** Size categories still active (Portal "sizes you deal in"). */
export function getActiveSizeCategories(): typeof SIZE_CATEGORIES {
  return SIZE_CATEGORIES.filter((s) => isCatalogActive(`size:${s.code}`, s.isActive));
}

/** Shape codes still active. Closed RapNet/GIA enum — a settings toggle
    filters which standard shapes are "in use"; values are never invented
    (an invented shape code would break RapNet uploads + cert formatting).
    Wired to the single-diamond shape picker in the stone intake wizard: a
    shape disabled in Settings drops out of intake (a row already saved with a
    since-disabled shape keeps it selectable, so editing never loses the value).
    The intake quick-picker offers a curated commercial subset of the catalogue
    — non-curated active shapes (cushion variants, baguette, etc.) are
    intentionally not fast-pick entries. The trade-code lookup in itemRowFormat
    keeps reading the FULL SHAPES list (a disabled shape on an existing stone
    must still format). */
export function getActiveShapes(): typeof SHAPES {
  return SHAPES.filter((s) => isCatalogActive(`shape:${s.code}`, s.isActive));
}
