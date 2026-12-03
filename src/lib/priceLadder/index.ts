/* Price ladder — shared module.
   Originally lived inline in src/ui/carats/Parcels.tsx. Promoted out of
   Parcels (M2 from the 2026-05-25 Diamonds Parcels audit + brief
   parcels-rebuild §4 C1 remainder) so any surface that needs to read or
   edit the $/ct ladder reads from one source. The ladder lives in
   browser localStorage as a per-device override; the default below is
   the seed.

   Future hook: DMDX live-pricing replaces these manual numbers once the
   API ships (per locked-decisions 2026-05-20 "DMDX-as-market-data-hub").
   Until then, operators tune the ladder manually in Settings →
   Records → Price ladder, and Parcels reads from this module. */

export type LadderRow = {
  band: string;
  /* Sieve numeric range — `lo` and `hi` are matched against the sub's
     parsed sieve number (e.g. "+11" → 11). Inclusive on both ends. */
  lo: number;
  hi: number;
  /* Per-rating $/ct prices. Keys are the demand-rank codes. */
  "+": number;
  "++": number;
  "+++": number;
};

export const DEFAULT_PRICE_LADDER: LadderRow[] = [
  { band: "+1 – +6",    lo: 0,    hi: 6.49,  "+": 120, "++": 150, "+++": 190 },
  { band: "+6.5 – +10", lo: 6.5,  hi: 10.99, "+": 210, "++": 260, "+++": 320 },
  { band: "+11 – +13",  lo: 11,   hi: 13.99, "+": 420, "++": 500, "+++": 600 },
  { band: "+14 and up", lo: 14,   hi: 999,   "+": 820, "++": 950, "+++": 1100 },
];

export const PARCEL_LADDER_KEY = "sprks.parcelPriceLadder.v1";

/* Cross-tab + cross-surface change event — fires when saveLadder writes.
   Consumers that hold a local copy of the ladder (e.g. Parcels.tsx) can
   listen to this and refresh, so an edit in Settings flows live
   into Parcels without a page reload. Storage events already fire
   cross-tab; this CustomEvent fires same-tab for the editor. */
export const PARCEL_LADDER_EVENT = "sprks:parcel-price-ladder-changed";

export function loadLadder(): LadderRow[] {
  if (typeof window === "undefined") return DEFAULT_PRICE_LADDER;
  try {
    const raw = window.localStorage.getItem(PARCEL_LADDER_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (Array.isArray(p) && p.length) return p as LadderRow[];
    }
  } catch {
    /* fall through to default */
  }
  return DEFAULT_PRICE_LADDER;
}

export function saveLadder(rows: LadderRow[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PARCEL_LADDER_KEY, JSON.stringify(rows));
    window.dispatchEvent(new CustomEvent(PARCEL_LADDER_EVENT, { detail: { rows } }));
  } catch {
    /* localStorage quota or disabled — ignore. */
  }
}

export type RatingKey = "+" | "++" | "+++";

export function ratKey(rat: string): RatingKey {
  const t = (rat || "+").trim();
  return t.startsWith("+++") ? "+++" : t.startsWith("++") ? "++" : "+";
}

/* Look up the $/ct price for a sub-band given its sieve label + demand rank.
   Returns null when no band in the ladder covers the sieve number, or when
   the sieve string isn't parseable. */
export function ladderPrice(
  ladder: LadderRow[],
  sieve: string,
  rat: string,
): number | null {
  const n = parseFloat(String(sieve).replace(/[^0-9.]/g, "")) || 0;
  const row = ladder.find((r) => n >= r.lo && n <= r.hi);
  return row ? row[ratKey(rat)] ?? null : null;
}
