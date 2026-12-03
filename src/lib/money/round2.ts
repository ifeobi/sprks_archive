/* The one canonical 2-decimal rounding helper (cents / grams).
 *
 * ERP audit #8b (2026-07-18): 20+ ad-hoc `round2` copies had drifted into
 * three behaviours — plain `Math.round(n*100)/100`, a `Number.EPSILON`
 * variant, and a `1e-6` variant. For any |n| >= 1 (i.e. all real money and
 * gram amounts) `Number.EPSILON` (2.2e-16) is below the value's ULP and adds
 * nothing, so the EPSILON copies were identical to plain; the `1e-6` copy
 * only differed at float-underflowed exact half-cents. Collapsing them here
 * removes the drift. The finite-guard (non-finite -> 0) is strictly safer
 * than the bare copies and matches the auction money kernel's prior version.
 */
export const round2 = (n: number): number =>
  Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;

/** Round to 3 decimals (grams / carats), same finite-guard. */
export const round3 = (n: number): number =>
  Math.round((Number.isFinite(n) ? n : 0) * 1000) / 1000;

/** Coerce anything non-finite (NaN / Infinity / undefined / null) to 0. */
export const safeNum = (x: unknown): number =>
  typeof x === "number" && Number.isFinite(x) ? x : 0;
